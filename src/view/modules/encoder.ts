// A KY-040 lying on the desk beside the breadboard: an EC11 encoder standing on a small black board, with a knob on its
// shaft that turns a click at a time and goes down when it's pushed. Its pins are at the right-hand end.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { CLICKS, KNOB, type Encoder } from '../../engine/sim/modules/encoder';
import { WIRE_HEX } from '../materials';
import { block, mergeGeometries, turned } from '../solids';
import {
  endLead,
  PCB,
  pinX,
  plain,
  PLUG,
  turnedLive,
  turnedRooms,
  turnedShapes,
  type BoardSpec,
  type Live,
  type ModuleModel,
  type Print,
  type Room,
  type Shape,
} from './kit';
import { letters, populated, SILK, type Smd } from './smd';

const DESK = 1.6;
const TOP = DESK + PCB;
const BOARD = { x0: -18, x1: 8.5, z0: 11, z1: 29.5 };
const MIDDLE = (BOARD.z0 + BOARD.z1) / 2;
/** The encoder, from its maker's drawing: its body, the threaded collar on it, and how far its shaft comes up. */
const BODY = { x: BOARD.x0 + 9.6, length: 13.75, width: 11.7, height: 6.7 };
const COLLAR = { radius: 3.5, height: 7 };
const SHAFT = 20;
/** The knob, and how far it goes down when it's pushed. */
const CAP = { radius: 7.5, foot: 7.6, top: 21 };
const PUSH = 0.5;
const HEADER = { x: BOARD.x1 - 2.4, y: 1.3 };
const JACK = BOARD.x1 + 0.7;
const PINS = ['CLK', 'DT', 'SW', '+', 'GND'];
const WIRES = [WIRE_HEX.yellow, WIRE_HEX.green, WIRE_HEX.blue, WIRE_HEX.red, WIRE_HEX.black];

const encoder: Smd = {
  x: BODY.x,
  z: MIDDLE,
  print(g) {
    g.fillStyle = '#c3c7cc';
    // Where its three legs go through at one end and its switch's two at the other.
    for (const [x, z] of [
      [-7.5, -2.5],
      [-7.5, 0],
      [-7.5, 2.5],
      [7, -2.5],
      [7, 2.5],
    ]) {
      g.beginPath();
      g.arc(x, z, 0.95, 0, Math.PI * 2);
      g.fill();
    }
  },
  build(put) {
    const { length, width, height } = BODY;
    put.body(0x2f6f57, block(length - 0.8, 2.2, width - 0.4, 0, 1.3, 0, 0.2));
    put.metal(
      // The metal cover, folded down over both sides.
      block(length, height - 2, width, 0, height - (height - 2) / 2, 0, 0.35),
      ...[-1, 1].map((side) => block(2.2, 4.4, 0.4, 0, 2.2, side * (width / 2 + 0.1))),
      new THREE.CylinderGeometry(COLLAR.radius, COLLAR.radius, COLLAR.height, 28).translate(
        0,
        height + COLLAR.height / 2,
        0,
      ),
      // Its legs, bent over the edge of the body.
      ...[-2.5, 0, 2.5].map((z) => block(1.6, 0.4, 0.9, -length / 2 - 0.5, 1.2, z)),
      ...[-2.5, 2.5].map((z) => block(1.2, 0.4, 0.9, length / 2 + 0.2, 1.2, z)),
    );
  },
};

const plugged: Smd = {
  x: HEADER.x,
  z: MIDDLE,
  print: () => {},
  build(put) {
    const at = PINS.map((_, i) => pinX(i, PINS.length));
    const from = JACK - HEADER.x;
    put.body(0x232427, block(2.5, 2.5, PINS.length * PITCH, 0, 1.25, 0));
    put.body(0x232427, ...at.map((z) => block(PLUG, 2.5, PITCH - 0.06, from + PLUG / 2, HEADER.y, z, 0.3)));
    put.metal(
      ...at.flatMap((z) => [
        block(from + 1, 0.64, 0.64, (from + 1) / 2, HEADER.y, z),
        new THREE.BoxGeometry(2.4, 2.54, 1.1).translate(from + 8.6, HEADER.y, z),
      ]),
    );
  },
};

const spec: BoardSpec = {
  ...BOARD,
  color: 'black',
  pins: [],
  desk: DESK,
  corner: 0.6,
  hole: 2.6,
  holes: [BOARD.z0 + 1.9, BOARD.z1 - 1.9].map((z) => [BOARD.x0 + 1.9, z] as const),
  print(p: Print) {
    PINS.forEach((name, i) =>
      letters(p.g, name, p.x(HEADER.x - 3.5), p.z(MIDDLE + pinX(i, PINS.length)), p.mm(1.3), SILK),
    );
  },
};

/** The knob about the middle of the encoder's shaft, y up from the top of its body. */
function cap(): { black: THREE.BufferGeometry; line: THREE.BufferGeometry } {
  const { radius: r, foot, top } = CAP;
  const RIBS = 28;
  const [from, to] = [foot + 2.2, top - 1.4];
  return {
    black: mergeGeometries([
      turned(
        [
          [3.6, foot],
          [r, foot],
          [r, foot + 1.6],
          [r - 0.7, foot + 2.2],
          [r - 1, top - 0.8],
          [r - 1.6, top],
          [0.001, top],
        ],
        40,
      ).toNonIndexed(),
      ...Array.from({ length: RIBS }, (_, i) =>
        new THREE.BoxGeometry(0.7, to - from, 0.7)
          .translate(r - 0.95, (from + to) / 2, 0)
          .rotateY((i / RIBS) * Math.PI * 2)
          .toNonIndexed(),
      ),
    ])!,
    line: mergeGeometries([
      new THREE.BoxGeometry(0.9, 0.1, 4.6).translate(0, top + 0.03, -(r - 1.7) + 2.3),
      new THREE.BoxGeometry(0.9, to - from, 0.12).translate(0, (from + to) / 2, -(r - 0.56)),
    ])!,
  };
}

const HIGH = TOP + BODY.height + CAP.top;
const body: { shapes: Shape[]; rooms: Room[]; controls: { name: string; room: Room }[] } = {
  shapes: populated(spec, [encoder, plugged]),
  rooms: [
    { ...BOARD, top: TOP + 0.4 },
    {
      x0: BODY.x - CAP.radius,
      x1: BODY.x + CAP.radius,
      z0: MIDDLE - CAP.radius,
      z1: MIDDLE + CAP.radius,
      top: HIGH,
    },
    {
      x0: HEADER.x - 1.3,
      x1: JACK + PLUG,
      z0: MIDDLE - 2.5 * PITCH,
      z1: MIDDLE + 2.5 * PITCH,
      top: TOP + HEADER.y + 1.3,
    },
  ],
  controls: [
    {
      name: KNOB,
      room: {
        x0: BODY.x - CAP.radius,
        x1: BODY.x + CAP.radius,
        z0: MIDDLE - CAP.radius,
        z1: MIDDLE + CAP.radius,
        bottom: TOP + BODY.height + CAP.foot,
        top: HIGH,
      },
    },
  ],
};

/** Turned half round behind the breadboard, so that it still reads the right way up. */
const TURNED = BOARD.z0 + BOARD.z1;

const lead = (far: boolean): NonNullable<ModuleModel['lead']> =>
  endLead({ colors: WIRES, x: JACK + PLUG, y: TOP + HEADER.y, z: MIDDLE, turned: TURNED }, far);

function knob(): Live {
  const { black, line } = cap();
  const shaft = new THREE.CylinderGeometry(3, 3, SHAFT, 24).translate(0, SHAFT / 2, 0);
  const object = new THREE.Group();
  object.add(
    new THREE.Mesh(black, plain('#26272a', 0.55, 0, 'foot')),
    new THREE.Mesh(line, plain('#f1f0ec', 0.6, 0, 'foot')),
    new THREE.Mesh(shaft, plain('#b9bcc1', 0.35, 1, 'foot')),
  );
  for (const mesh of object.children) mesh.castShadow = mesh.receiveShadow = true;
  const rest = new THREE.Vector3(BODY.x, TOP + BODY.height, MIDDLE);
  object.position.copy(rest);
  const frame = new THREE.Group().add(object);
  let shown = '';
  return {
    object: frame,
    update({ state, around, pressed }) {
      const clicks = state ? (state as Encoder).at / 4 : (around.turn ?? 0);
      const down = pressed.has(KNOB);
      const now = `${clicks} ${down}`;
      if (now === shown) return false;
      shown = now;
      object.rotation.y = -(clicks / CLICKS) * Math.PI * 2;
      object.position.y = rest.y - (down ? PUSH : 0);
      return 'moved';
    },
    dispose() {
      black.dispose();
      line.dispose();
      shaft.dispose();
    },
  };
}

export const ENCODER: ModuleModel = {
  ...body,
  lead: lead(false),
  live: knob,
  far: {
    shapes: turnedShapes(body.shapes, TURNED),
    rooms: turnedRooms(body.rooms, TURNED),
    controls: body.controls.map(({ name, room }) => ({ name, room: turnedRooms([room], TURNED)[0] })),
    lead: lead(true),
    live: () => turnedLive(knob(), TURNED),
  },
};
