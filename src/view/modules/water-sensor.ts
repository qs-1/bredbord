// The water level sensor lying on the desk beside the breadboard, its pins towards it: a red board with ten bare traces
// down the part that goes in the water, and as much water over them as it's set to.

import * as THREE from 'three';
import { WIRE_HEX } from '../materials';
import { block } from '../solids';
import {
  leadPath,
  PCB,
  pinX,
  PLUG,
  plugRoom,
  plugs,
  wires,
  type BoardSpec,
  type Live,
  type ModuleModel,
  type Print,
} from './kit';
import { chip, led, letters, populated, resistor, SILK, type Smd } from './smd';

const DESK = 1.3;
const TOP = DESK + PCB;
const HALF = 10;
/** Where the wires go into the plugs, where those end, and the board. */
const IN = 10;
const JACK = IN + PLUG;
const Z0 = JACK + 0.7;
const Z1 = Z0 + 60;
/** How far in its waist is cut, and the ends of that. */
const WAIST = { by: 2.7, from: Z0 + 5.6, to: Z0 + 16 };
const PINS = ['S', '+', '−'];
const WIRES = [WIRE_HEX.yellow, WIRE_HEX.red, WIRE_HEX.black];
const PIN_Y = 1.3;
/** The traces: how far apart, and how much of the board's end they leave free. All the water there can be covers 40 mm. */
const TRACE = { pitch: 1.83, end: 0.8, length: 40.6 };
const LAMP = { x: 4.7, z: Z0 + 7.1 };

const traces: Smd = {
  x: 0,
  z: 0,
  print: () => {},
  build(put) {
    put.metal(
      ...Array.from({ length: 10 }, (_, i) => {
        // Every other one starts a little lower, from the side it's joined on.
        const length = TRACE.length - (i % 2 ? 1.1 : 0);
        return block(0.75, 0.07, length, (i - 4.5) * TRACE.pitch, 0.035, Z1 - TRACE.end - length / 2);
      }),
    );
  },
};

/** The pins bent over the end, with the lead's plugs on them. */
const plugged: Smd = {
  x: 0,
  z: Z0,
  print: () => {},
  build(put) {
    const at = PINS.map((_, i) => pinX(i, PINS.length));
    put.body(0x232427, block(PINS.length * 2.54, 2.5, 2.5, 0, 1.25, 1.6));
    put.body(0x232427, ...at.map((x) => block(2.48, 2.5, PLUG, x, PIN_Y, JACK - Z0 - PLUG / 2, 0.3)));
    put.metal(
      ...at.flatMap((x) => [
        block(0.64, 0.64, 2.4, x, PIN_Y, 0),
        // What shows in the windows of the plugs.
        new THREE.BoxGeometry(1.1, 2.54, 2.4).translate(x, PIN_Y, JACK - Z0 - 8.6),
      ]),
    );
  },
};

const spec: BoardSpec = {
  x0: -HALF,
  x1: HALF,
  z0: Z0,
  z1: Z1,
  color: 'red',
  pins: [],
  desk: DESK,
  shape() {
    const { by, from, to } = WAIST;
    const s = new THREE.Shape();
    // Down one side and up the other; what's towards you is down.
    const side = (k: 1 | -1): [number, number][] => [
      [k * HALF, from],
      [k * (HALF - by), from + 1.8],
      [k * (HALF - by), to - 2.9],
      [k * HALF, to],
    ];
    s.moveTo(-HALF, -Z0);
    for (const [x, z] of [[HALF, Z0], ...side(1), [HALF, Z1], [-HALF, Z1], ...side(-1).reverse()]) s.lineTo(x, -z);
    s.closePath();
    for (const x of [-1, 1]) s.holes.push(new THREE.Path().absellipse(x * 7.2, -(Z0 + 2.6), 1.5, 1.5, 0, Math.PI * 2));
    return s;
  },
  print(p: Print) {
    PINS.forEach((name, i) => {
      const x = pinX(i, PINS.length);
      p.outline(x - 1.27, Z0 + 3.1, x + 1.27, Z0 + 5.4, 0.2);
      letters(p.g, name, p.x(x), p.z(Z0 + 4.25), p.mm(1.3), SILK);
    });
    letters(p.g, 'Power', p.x(4.3), p.z(LAMP.z + 1.7), p.mm(0.95), SILK);
  },
};

const PARTS: readonly Smd[] = [
  traces,
  plugged,
  led([LAMP.x, LAMP.z], '0603'),
  resistor([-5.2, Z0 + 11.6, 1], '0603', '101'),
  resistor([1.9, Z0 + 11.6, 1], '0603', '102'),
  resistor([4.5, Z0 + 11.6, 1], '0603', '101'),
  chip([-1.7, Z0 + 11.6], {
    length: 2.9,
    width: 1.3,
    height: 1,
    span: 2.4,
    pitch: 0.95,
    legs: [[-1, 1], [0]],
    marks: ['J3Y'],
    mark: 0.7,
  }),
];

const WATER = new THREE.MeshStandardMaterial({
  color: 0x3f9fe0,
  roughness: 0.06,
  metalness: 0,
  transparent: true,
  opacity: 0.42,
  depthWrite: false,
});
const POWER = new THREE.MeshBasicMaterial({ color: 0xff5a4a, toneMapped: false });

function water(): Live {
  // As deep as it is long, a millimetre of it.
  const geometry = block(2 * HALF + 3, 1.5, 1);
  const sheet = new THREE.Mesh(geometry, WATER);
  const lamp = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.7).rotateX(-Math.PI / 2), POWER);
  lamp.position.set(LAMP.x, TOP + 0.66, LAMP.z);
  sheet.renderOrder = 5;
  const object = new THREE.Group().add(sheet, lamp);
  let shown = '';
  return {
    object,
    update({ around, lights }) {
      const [deep, on] = [around.water ?? 0, (lights[0]?.brightness ?? 0) > 0.02];
      const now = `${deep} ${on}`;
      if (now === shown) return false;
      shown = now;
      sheet.visible = deep > 0;
      const [from, to] = [Z1 - TRACE.end - deep, Z1 + 1.5];
      sheet.scale.z = to - from;
      sheet.position.set(0, TOP - 0.2, (from + to) / 2);
      lamp.visible = on;
      return true;
    },
    dispose() {
      geometry.dispose();
      lamp.geometry.dispose();
    },
  };
}

export const WATER_SENSOR: ModuleModel = {
  shapes: populated(spec, PARTS),
  rooms: [
    { x0: -HALF, x1: HALF, z0: Z0, z1: Z1, top: TOP + 1 },
    { x0: -1.5 * 2.54, x1: 1.5 * 2.54, z0: IN, z1: Z0 + 2.9, top: TOP + PIN_Y + 1.3 },
  ],
  lead: {
    rooms: [plugRoom(PINS.length)],
    shapes: (lie) => [
      ...plugs(PINS.length, 1),
      wires('leads-wires', () =>
        WIRES.map((color, i) => {
          const [x, y] = [pinX(i, PINS.length), TOP + PIN_Y];
          return {
            color,
            radius: 0.6,
            path: leadPath(
              lie,
              [pinX(lie.crossed ? 2 - i : i, PINS.length), PLUG, 0],
              [
                [x, y + 1.4, IN - 5],
                [x, y, IN - 1.4],
                [x, y, IN + 0.4],
              ],
              lie.crossed ? i * 3 : 0,
            ),
          };
        }),
      ),
    ],
  },
  live: water,
};
