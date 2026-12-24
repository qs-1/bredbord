// A USB serial adapter on the desk beside the board: a red circuit board with a USB-C socket at one end, and six jumper
// wires from its pins to the breadboard, in the colours the cables made for such pins have.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import type { UsbSerial } from '../../engine/sim/modules/usb-serial';
import { WIRE_HEX } from '../materials';
import { block, mergeGeometries, moulded, roundedBox } from '../solids';
import {
  leadPath,
  PCB,
  pinX,
  plain,
  plugRoom,
  plugs,
  PLUG,
  wires,
  type BoardSpec,
  type Going,
  type ModuleModel,
  type Shape,
} from './kit';
import { capacitor, chip, lamp, led, populated, resistor, rounds, row, together, tracks } from './smd';

const PINS = ['GND', 'CTS', 'VCC', 'TXD', 'RXD', 'DTR'];
const COLOURS = [WIRE_HEX.black, 0x7b4a2a, WIRE_HEX.red, WIRE_HEX.orange, WIRE_HEX.yellow, WIRE_HEX.green];
/** The board, and how high it lies on the ends of what's soldered through it. */
const NEAR = 25;
const LONG = 35.3;
const HALF = 8.65;
const FAR = NEAR + LONG;
const DESK = 1.5;
const TOP = DESK + PCB;
/** How high its pins are, lying down, and how far their sockets reach towards the breadboard. */
const PIN_Y = TOP + 1.27;
/** A place on it, by how far that is from the USB end and across from the side with GND. */
const at = (along: number, across: number): [number, number] => [across - HALF, FAR - along];

const TRACE = '#8c2722';
const RING = '#d9dadb';
const HOLE = '#3a2420';
/** The holes down each side. */
const SIDES: readonly (readonly [across: number, names: readonly string[]])[] = [
  [1.05, ['DCD', 'DSR', 'GND', 'RI', 'RXD', 'VCC', 'RTS', 'DTR']],
  [2 * HALF - 1.05, ['PWR', 'TEN', 'SLP', 'CTS', '3V3', '5V', 'RXL', 'TXL']],
];
const holeAt = (i: number): number => 10.8 + i * 2.47;

const LEDS = { power: at(2.9, 14.9), rx: at(12.6, 11), tx: at(15.2, 11) };
const JUMPER = 28.4;

const SPEC: BoardSpec = {
  x0: -HALF,
  x1: HALF,
  z0: NEAR,
  z1: FAR,
  color: 'red',
  pins: [],
  desk: DESK,
  corner: 0.3,
  print(p) {
    const line = (...points: [number, number][]): [number, number][] => points.map(([a, b]) => at(a, b));
    tracks(
      p,
      TRACE,
      0.3,
      ...[0, 1, 2, 3].map((i) => line([8.4, 7.2 + i * 0.9], [10.6, 7.2 + i * 0.9], [17, 5.8 + i * 1.6])),
      ...[2, 3, 4, 5, 6].map((i) => line([holeAt(i), 1.4], [holeAt(i) - 0.5, 3.4], [holeAt(i) - 0.9, 5])),
      ...[3, 4, 5, 6].map((i) => line([holeAt(i), 15.9], [holeAt(i) - 0.5, 14], [holeAt(i) - 0.9, 12.4])),
    );
    for (const [across, names] of SIDES) {
      const holes = names.map((_, i) => at(holeAt(i), across));
      rounds(p, RING, 0.86, ...holes);
      rounds(p, HOLE, 0.48, ...holes);
      names.forEach((name, i) => {
        const [x, z] = at(holeAt(i), across + (across < HALF ? 1.95 : -1.95));
        p.text(name, x, z, 0.82);
      });
    }
    // Its pins' names, as big as there's room for.
    PINS.forEach((name, i) => p.text(name, pinX(i, 6), NEAR + 3.35, 1.05));
    p.outline(...at(JUMPER + 1.4, 5), ...at(JUMPER - 1.4, 12.4), 0.18);
  },
};

const PARTS = [
  // A 28-pin chip, its long side along the board.
  chip([...at(21.6, HALF), 1], {
    length: 10.2,
    width: 5.3,
    height: 1.75,
    span: 7.8,
    pitch: 0.65,
    legs: [row(14), row(14)],
    leg: 0.3,
    marks: ['FT232RL', '2309-C'],
    mark: 1.25,
    dot: true,
  }),
  resistor([...at(12.6, 6.4), 0], '0805', '102', [3.5, 2.1]),
  resistor([...at(15.2, 6.4), 0], '0805', '102', [3.5, 2.1]),
  led([...LEDS.rx, 0], '0805', [3.5, 2.1]),
  led([...LEDS.tx, 0], '0805', [3.5, 2.1]),
  capacitor([...at(2.9, 2.2), 1], '0805', [3.5, 2.1]),
  led([...LEDS.power, 1], '0805', [3.5, 2.1]),
  resistor([...at(7.3, 15.3), 1], '0805', '102', [3.5, 2.1]),
  resistor([...at(7.3, 2), 1], '0805', '512', [3.5, 2.1]),
];

/** The three pins of the jumper that sets 5 V or 3.3 V, and its cap on the two for 5 V. */
const CHOICE = [0, 1, 2].map((i) => at(JUMPER, 6.1 + i * PITCH));

const socket: readonly Shape[] = [
  {
    name: 'usb',
    material: plain(0xc3c6ca, 0.3, 0.9, 'foot'),
    geometry: () =>
      mergeGeometries([
        // The shell, lying on the board with its mouth over the end.
        moulded(roundedBox(8.9, 3.2, 1.25), [
          [0, 0.12],
          [0.12, 0],
          [7.2, 0],
          [7.35, 0.15],
        ])
          .rotateX(Math.PI / 2)
          .translate(0, TOP + 1.65, FAR - 7),
        ...[-1, 1].flatMap((side) =>
          [1.6, 5.4].map((along) => block(0.5, 1.1, 1.3, side * 4.55, TOP + 0.5, FAR - along, 0.1)),
        ),
      ])!,
  },
  {
    name: 'usb-mouth',
    material: plain(0x141517, 0.5, 0, 'foot'),
    geometry: () =>
      moulded(roundedBox(8.2, 2.5, 0.95), [
        [0, 0],
        [0.03, 0],
      ])
        .rotateX(Math.PI / 2)
        .translate(0, TOP + 1.65, FAR + 0.36),
  },
];

const header: readonly Shape[] = [
  {
    name: 'black',
    material: plain(0x2b2c2f, 0.44, 0, 'foot'),
    geometry: () =>
      mergeGeometries([
        // The strip its pins are in, and the sockets of the jumper wires pushed onto them.
        ...PINS.map((_, i) => block(2.5, 2.5, 2.5, pinX(i, 6), PIN_Y, NEAR + 1.25, 0.35)),
        ...PINS.map((_, i) => block(2.48, 2.48, PLUG, pinX(i, 6), PIN_Y, NEAR - 0.3 - PLUG / 2, 0.3)),
        ...CHOICE.map(([x, z]) => block(2.5, 2.5, 2.5, x, TOP + 1.25, z, 0.35)),
        block(2 * PITCH - 0.2, 6, 2.5, (CHOICE[1][0] + CHOICE[2][0]) / 2, TOP + 5.5, CHOICE[1][1], 0.4),
      ])!,
  },
  {
    name: 'header-pins',
    material: plain(0xcfd2d7, 0.27, 1, 'foot'),
    geometry: () =>
      mergeGeometries(
        [
          block(0.64, 6, 0.64, CHOICE[0][0], TOP + 5.4, CHOICE[0][1]),
          // Bent down through the board, and what it lies on.
          ...PINS.flatMap((_, i) => [
            block(0.64, 0.64, 1.6, pinX(i, 6), PIN_Y, NEAR - 0.1),
            new THREE.ConeGeometry(0.75, DESK, 8, 1, true)
              .rotateX(Math.PI)
              .translate(pinX(i, 6), DESK / 2, NEAR + 1.4)
              .toNonIndexed(),
          ]),
          ...CHOICE.map(([x, z]) =>
            new THREE.ConeGeometry(0.75, DESK, 8, 1, true)
              .rotateX(Math.PI)
              .translate(x, DESK / 2, z)
              .toNonIndexed(),
          ),
        ].map((g) => (g.index ? g.toNonIndexed() : g)),
      )!,
  },
];

/** Lit for a moment by every byte, long enough to be seen. */
function wink(count: (its: UsbSerial) => number): (now: Going) => boolean {
  let was = 0;
  let until = 0;
  return ({ state }) => {
    const now = performance.now();
    const n = state ? count(state as UsbSerial) : 0;
    if (n > was) until = now + 70;
    was = n;
    return !!state && now < until;
  };
}

const lit = ([x, z]: [number, number], color: number, on: (now: Going) => boolean, turned = false) =>
  lamp({ at: new THREE.Vector3(x, TOP + 0.4, z), size: turned ? [1.1, 0.75, 1.25] : [1.25, 0.75, 1.1], color, on });

export const USB_SERIAL: ModuleModel = {
  shapes: [...populated(SPEC, PARTS), ...socket, ...header],
  rooms: [
    { x0: -HALF, x1: HALF, z0: NEAR, z1: FAR, top: TOP + 3.4 },
    { x0: -4, x1: 6, z0: FAR - JUMPER - 1.4, z1: FAR - JUMPER + 1.4, top: TOP + 8.6 },
    { x0: -3 * PITCH, x1: 3 * PITCH, z0: NEAR - PLUG - 0.4, z1: NEAR, top: PIN_Y + 1.3 },
  ],
  lead: {
    rooms: [plugRoom(6)],
    shapes: (lie) => [
      wires('leads-wires', () =>
        PINS.map((_, i) => {
          const to = pinX(i, 6);
          const [y, end] = [PIN_Y, NEAR - PLUG - 0.3];
          return {
            color: COLOURS[i],
            path: leadPath(
              lie,
              [pinX(lie.crossed ? 5 - i : i, 6), PLUG, 0],
              [
                [to, y, end - 3.4],
                [to, y, end - 1.4],
                [to, y, end + 0.2],
              ],
              // Where they cross, each goes over its neighbour.
              lie.crossed ? i * 0.9 : 0,
            ),
          };
        }),
      ),
      ...plugs(6, 1),
    ],
  },
  live: () =>
    together(
      lit(LEDS.power, 0xff3524, ({ state }) => !!state, true),
      lit(
        LEDS.rx,
        0x4dff6a,
        wink((its) => its.heard),
      ),
      lit(
        LEDS.tx,
        0xffb02e,
        wink((its) => its.sent),
      ),
    ),
};
