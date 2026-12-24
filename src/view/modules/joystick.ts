// A KY-023 joystick lying on the desk beside the breadboard: a metal box with its two potentiometers on its sides and
// the switch that pushing it down presses, under a rubbery cap that leans the way it's pushed. Its pins are at the
// left, the way round its X and Y are printed for.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { STICK } from '../../engine/sim/modules/joystick';
import { WIRE_HEX } from '../materials';
import { block, turned } from '../solids';
import {
  leadPath,
  PCB,
  pinX,
  plain,
  PLUG,
  plugRoom,
  plugs,
  turnedLive,
  turnedRooms,
  turnedShapes,
  wires,
  type At,
  type BoardSpec,
  type Lie,
  type Live,
  type ModuleModel,
  type Print,
  type Room,
  type Shape,
} from './kit';
import { letters, populated, SILK, type Smd } from './smd';

const DESK = 1.6;
const TOP = DESK + PCB;
const BOARD = { x0: -10, x1: 24, z0: 11, z1: 37.2 };
/** The box, and what it's turned about. */
const BOX = { x: BOARD.x0 + 17.4, z: BOARD.z0 + 11.4, width: 16.6, height: 11 };
const PIVOT = new THREE.Vector3(BOX.x, TOP + 6, BOX.z);
/** How far it leans pushed all the way, radians, and how far down it goes when pressed, mm. */
const LEAN = 0.42;
const PUSH = 0.7;
const HEADER = { x: BOARD.x0 + 2.4, z: BOARD.z0 + 12.2, y: 1.3 };
const JACK = BOARD.x0 - 0.7;
const PINS = ['GND', '+5V', 'VRx', 'VRy', 'SW'];
const WIRES = [WIRE_HEX.black, WIRE_HEX.red, WIRE_HEX.yellow, WIRE_HEX.green, WIRE_HEX.blue];

/** The metal box, open at the top, with a potentiometer on two of its sides and the switch on a third. */
const works: Smd = {
  x: BOX.x,
  z: BOX.z,
  print(g) {
    g.strokeStyle = SILK;
    g.lineWidth = 0.18;
    g.strokeRect(-BOX.width / 2 - 0.8, -BOX.width / 2 - 0.8, BOX.width + 1.6, BOX.width + 1.6);
    g.strokeRect(-4, BOX.width / 2 + 0.8, 8, 6);
  },
  build(put) {
    const [w, h] = [BOX.width, BOX.height];
    const side = w / 2;
    put.metal(block(w, h - 1.2, w, 0, (h - 1.2) / 2 + 0.4, 0, 0.5), block(w + 0.5, 0.5, w + 0.5, 0, h - 0.6, 0, 0.12));
    // The potentiometers, round at the back where they turn.
    const pot = (turn: number): THREE.BufferGeometry[] =>
      [
        block(9.6, 6.4, 2.6, 0, 4.4, -side - 1.4, 0.4),
        new THREE.CylinderGeometry(3, 3, 1, 24).rotateX(Math.PI / 2).translate(0, 6, -side - 3),
      ].map((g) => g.rotateY(turn));
    put.body(0x202124, ...pot(0), ...pot(-Math.PI / 2));
    put.body(0x202124, block(6.2, 5.4, 5.6, 0, 2.9, side + 3.2, 0.3));
    put.metal(block(5.4, 0.4, 4.8, 0, 5.8, side + 3.2));
    put.body(0xefeee8, new THREE.CylinderGeometry(1.5, 1.5, 2.6, 18).translate(0, 7, side + 3.2));
  },
};

const plugged: Smd = {
  x: HEADER.x,
  z: HEADER.z,
  print: () => {},
  build(put) {
    const at = PINS.map((_, i) => pinX(i, PINS.length));
    const from = JACK - HEADER.x;
    put.body(0x232427, block(2.5, 2.5, PINS.length * PITCH, 0, 1.25, 0));
    put.body(0x232427, ...at.map((z) => block(PLUG, 2.5, PITCH - 0.06, from - PLUG / 2, HEADER.y, z, 0.3)));
    put.metal(
      ...at.flatMap((z) => [
        block(1 - from, 0.64, 0.64, (from - 1) / 2, HEADER.y, z),
        new THREE.BoxGeometry(2.4, 2.54, 1.1).translate(from - 8.6, HEADER.y, z),
      ]),
    );
  },
};

const spec: BoardSpec = {
  ...BOARD,
  color: 'black',
  pins: [],
  desk: DESK,
  corner: 0.8,
  hole: 3.2,
  holes: [-13.3, 13.3].flatMap((x) => [-10, 10].map((z) => [17 + BOARD.x0 + x, 13.1 + BOARD.z0 + z] as const)),
  print(p: Print) {
    PINS.forEach((name, i) =>
      letters(p.g, name, p.x(HEADER.x + 3.6), p.z(HEADER.z + pinX(i, PINS.length)), p.mm(1.25), SILK),
    );
    letters(p.g, 'R5', p.x(BOARD.x1 - 8), p.z(BOARD.z1 - 5.4), p.mm(1.1), SILK);
    p.outline(BOARD.x1 - 10.2, BOARD.z1 - 4.4, BOARD.x1 - 5.8, BOARD.z1 - 2.2);
  },
};

const RUBBER = plain('#383b40', 0.72, 0, 'foot');
/** The cap, about what it turns on: a hollow dome that covers the works, a neck, and the pad for a thumb. */
const cap = (): THREE.BufferGeometry =>
  turned(
    [
      [11.4, 3.4],
      [11.9, 4.6],
      [11.6, 7.4],
      [10.2, 10.2],
      [7.8, 12.4],
      [5.4, 13.6],
      [4.7, 15],
      [4.9, 16.6],
      [7, 17.6],
      [8.9, 18.5],
      [9.4, 19.4],
      [9.1, 20.3],
      [7.6, 21.2],
      [4.6, 21.9],
      [0.001, 22.2],
    ],
    40,
  );
/** Inside it, dark. */
const lining = (): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(6, 11.3, 5, 32, 1, true).scale(-1, 1, 1).translate(0, 5.9, 0);

const HIGH = PIVOT.y + 22.2;
const body: { shapes: Shape[]; rooms: Room[]; controls: { name: string; room: Room }[] } = {
  shapes: populated(spec, [works, plugged]),
  rooms: [
    { ...BOARD, top: TOP + 0.4 },
    { x0: BOX.x - 11.9, x1: BOX.x + 11.9, z0: BOX.z - 11.9, z1: BOX.z + 11.9, top: HIGH },
    {
      x0: JACK - PLUG,
      x1: HEADER.x + 1.3,
      z0: HEADER.z - 2.5 * PITCH,
      z1: HEADER.z + 2.5 * PITCH,
      top: TOP + HEADER.y + 1.3,
    },
  ],
  controls: [
    {
      name: STICK,
      room: { x0: BOX.x - 11, x1: BOX.x + 11, z0: BOX.z - 11, z1: BOX.z + 11, bottom: PIVOT.y + 6, top: HIGH },
    },
  ],
};

// ---- its lead ----

/** Turned half round behind the breadboard, so that up and left stay up and left. */
const TURNED = BOARD.z0 + BOARD.z1;

/** The way each wire goes on from the breadboard's edge: down past the end of its plug, and round into it. */
function ends(pin: number, far: boolean): readonly At[] {
  const side = far ? 1 : -1;
  const at = HEADER.z + pinX(pin, PINS.length);
  const z = far ? TURNED - at : at;
  const [x, y] = [side * (PLUG - JACK), TOP + HEADER.y];
  return [
    [x + side * 8, y + 9, z - 6],
    [x + side * 9.4, y + 2.6, z - 1.3],
    [x + side * 5, y, z],
    [x - side * 0.4, y, z],
  ];
}

const lead = (far: boolean): NonNullable<ModuleModel['lead']> => ({
  rooms: [plugRoom(PINS.length)],
  shapes: (lie: Lie): Shape[] => [
    ...plugs(PINS.length, 1),
    wires('leads-wires', () =>
      WIRES.map((color, i) => ({
        color,
        radius: 0.6,
        path: leadPath(
          lie,
          [pinX(lie.crossed ? 4 - i : i, PINS.length), PLUG, 0],
          ends(i, far),
          (far ? 4 - i : i) * 1.6,
        ),
      })),
    ),
  ],
});

function stick(): Live {
  const [outside, inside] = [cap(), lining()];
  const object = new THREE.Group();
  object.add(new THREE.Mesh(outside, RUBBER), new THREE.Mesh(inside, RUBBER));
  for (const mesh of object.children) mesh.castShadow = mesh.receiveShadow = true;
  object.position.copy(PIVOT);
  const frame = new THREE.Group().add(object);
  let shown = '';
  return {
    object: frame,
    update({ around, pressed }) {
      const [x, y, down] = [around.x ?? 0, around.y ?? 0, pressed.has(STICK)];
      const now = `${x} ${y} ${down}`;
      if (now === shown) return false;
      shown = now;
      object.rotation.set((y / 100) * LEAN, 0, (-x / 100) * LEAN);
      object.position.y = PIVOT.y - (down ? PUSH : 0);
      return 'moved';
    },
    dispose() {
      outside.dispose();
      inside.dispose();
    },
  };
}

export const JOYSTICK: ModuleModel = {
  ...body,
  lead: lead(false),
  live: stick,
  far: {
    shapes: turnedShapes(body.shapes, TURNED),
    rooms: turnedRooms(body.rooms, TURNED),
    controls: body.controls.map(({ name, room }) => ({ name, room: turnedRooms([room], TURNED)[0] })),
    lead: lead(true),
    live: () => turnedLive(stick(), TURNED),
  },
};
