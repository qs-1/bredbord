// A KY-038 lying on the desk beside the breadboard: a small red board with a silver microphone looking out over one end,
// a tall blue trimmer, and its pins at the other. One of its LEDs says it has power and the other goes with DO.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { CLAP } from '../../engine/sim/modules/sound-sensor';
import { WIRE_HEX } from '../materials';
import { block } from '../solids';
import {
  endLead,
  PCB,
  pinX,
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
import { capacitor, chip, led, letters, populated, resistor, rounds, SILK, type Smd } from './smd';

const DESK = 1.6;
const TOP = DESK + PCB;
/** 35 × 15 mm, its microphone at x0. */
const BOARD = { x0: -26.5, x1: 8.5, z0: 11, z1: 26 };
const at = (along: number, up: number): [x: number, z: number] => [BOARD.x0 + along, BOARD.z1 - up];
/** Cut out of its end for the microphone. */
const NOTCH = { deep: 3.6, from: BOARD.z1 - 10.6, to: BOARD.z1 - 4.2 };
const MIC = { radius: 2.95, length: 5.6, x: BOARD.x0 + 0.5, z: (NOTCH.from + NOTCH.to) / 2, y: 2.3 };
const TRIMMER = { length: 9.5, width: 4.85, height: 10 };
const HEADER = { x: BOARD.x1 - 2.4, y: 1.3 };
const JACK = BOARD.x1 + 0.7;
const MIDDLE = BOARD.z1 - 7.55;
const PINS = ['DO', '+', 'G', 'AO'];
const WIRES = [WIRE_HEX.yellow, WIRE_HEX.red, WIRE_HEX.black, WIRE_HEX.green];
const LAMPS = [
  { at: at(25, 13), color: 0xff5a4a },
  { at: at(25, 1.6), color: 0x7dff6a },
];

const microphone: Smd = {
  x: MIC.x,
  z: MIC.z,
  print(g) {
    for (const side of [-1, 1]) {
      g.fillStyle = '#c3c7cc';
      g.fillRect(6.1 - 0.9, side * 1.27 - 0.9, 1.8, 1.8);
    }
  },
  build(put) {
    const { radius, length, y } = MIC;
    const lying = (r: number, long: number, x: number): THREE.BufferGeometry =>
      new THREE.CylinderGeometry(r, r, long, 32).rotateZ(Math.PI / 2).translate(x, y, 0);
    put.metal(
      lying(radius, length - 0.3, 0.15),
      new THREE.TorusGeometry(radius - 0.35, 0.35, 8, 32).rotateY(Math.PI / 2).translate(-length / 2 + 0.3, y, 0),
      ...[-1, 1].flatMap((side) => [
        block(3.6, 0.5, 0.5, length / 2 + 1.5, y, side * 1.27),
        block(0.5, y, 0.5, length / 2 + 3.3, y / 2, side * 1.27),
      ]),
    );
    // The felt over its hole, and the board its legs come out of.
    put.body(0x1b1b1d, lying(radius - 0.45, 0.12, -length / 2 + 0.16));
    put.body(0x2f5d43, lying(radius - 0.5, 0.12, length / 2 + 0.03));
  },
};

const trimmer: Smd = {
  x: at(18.3, 2.2)[0],
  z: at(18.3, 2.2)[1],
  print(g) {
    g.fillStyle = '#2f69c4';
    g.fillRect(-TRIMMER.length / 2, -TRIMMER.width / 2, TRIMMER.length, TRIMMER.width);
    letters(g, 'W104', -1.2, 0, 2, '#16305c');
  },
  build(put) {
    const { length, width, height } = TRIMMER;
    put.body(0x2f69c4, block(length, height, width, 0, height / 2 + 0.2, 0, 0.2));
    put.face(length - 0.4, width - 0.4, height + 0.2);
    const [x, y, z] = [length / 2 - 1.3, height + 0.2, 1.1];
    put.body(
      0xc79a45,
      new THREE.CylinderGeometry(1.1, 1.1, 1.5, 20).translate(x, y + 0.75, z),
      // Its slot, between two halves of its head.
      ...[-1, 1].map((side) => block(1.7, 0.4, 0.75, x, y + 1.6, z + side * 0.6)),
    );
  },
};

const plugged: Smd = {
  x: HEADER.x,
  z: MIDDLE,
  print: () => {},
  build(put) {
    const pins = PINS.map((_, i) => pinX(i, PINS.length));
    const from = JACK - HEADER.x;
    put.body(0x232427, block(2.5, 2.5, PINS.length * PITCH, 0, 1.25, 0));
    put.body(0x232427, ...pins.map((z) => block(PLUG, 2.5, PITCH - 0.06, from + PLUG / 2, HEADER.y, z, 0.3)));
    put.metal(
      ...pins.flatMap((z) => [
        block(from + 1, 0.64, 0.64, (from + 1) / 2, HEADER.y, z),
        new THREE.BoxGeometry(2.4, 2.54, 1.1).translate(from + 8.6, HEADER.y, z),
      ]),
    );
  },
};

const HOLE = at(26.3, 7.7);
const spec: BoardSpec = {
  ...BOARD,
  color: 'red',
  pins: [],
  desk: DESK,
  shape() {
    const { x0, x1, z0, z1 } = BOARD;
    const { deep, from, to } = NOTCH;
    const s = new THREE.Shape();
    s.moveTo(x0, -z0);
    for (const [x, z] of [
      [x1, z0],
      [x1, z1],
      [x0, z1],
      [x0, to],
      [x0 + deep, to],
      [x0 + deep, from],
      [x0, from],
    ])
      s.lineTo(x, -z);
    s.closePath();
    s.holes.push(new THREE.Path().absellipse(HOLE[0], -HOLE[1], 1.6, 1.6, 0, Math.PI * 2));
    return s;
  },
  print(p: Print) {
    const { g } = p;
    const say = (words: string, along: number, up: number, size: number): void =>
      letters(g, words, p.x(at(along, up)[0]), p.z(at(along, up)[1]), p.mm(size), SILK);
    // Round the hole, and where a bigger microphone would go.
    g.strokeStyle = '#c3c7cc';
    g.lineWidth = p.mm(0.7);
    g.beginPath();
    g.arc(p.x(HOLE[0]), p.z(HOLE[1]), p.mm(2), 0, Math.PI * 2);
    g.stroke();
    rounds(p, '#c3c7cc', 1, at(2.3, 1.6), at(2.3, 12.6));
    say('S', 4.9, 1.6, 1.5);
    say('G', 4.9, 12.6, 1.5);
    say('+', 9.4, 9.4, 1.5);
    say('AO', 29.4, 3.8, 1.35);
    say('G', 29.4, 6.3, 1.35);
    say('+', 29.4, 8.8, 1.35);
    say('DO', 29.4, 11.3, 1.35);
  },
};

const PARTS: readonly Smd[] = [
  microphone,
  trimmer,
  plugged,
  chip([...at(18.4, 10.3), 1], {
    length: 4.9,
    width: 3.9,
    height: 1.5,
    span: 6,
    pitch: 1.27,
    legs: [
      [-1.5, -0.5, 0.5, 1.5],
      [-1.5, -0.5, 0.5, 1.5],
    ],
    marks: ['LM393'],
    mark: 0.95,
    dot: true,
  }),
  resistor(at(11, 1.5), '0805', '104', [3.2, 1.9]),
  resistor(at(11, 4.8), '0805', '151', [3.2, 1.9]),
  capacitor(at(11, 10), '0805', [3.2, 1.9]),
  resistor(at(11, 12.6), '0805', '104', [3.2, 1.9]),
  ...LAMPS.map((lamp) => led(lamp.at, '0805', [3.2, 1.9])),
  resistor(at(29, 1.5), '0805', '103', [3.2, 1.9]),
  resistor(at(29, 13.4), '0805', '102', [3.2, 1.9]),
];

const MIC_ROOM: Room = {
  x0: MIC.x - MIC.length / 2,
  x1: MIC.x + MIC.length / 2 + 0.4,
  z0: MIC.z - MIC.radius,
  z1: MIC.z + MIC.radius,
  bottom: TOP + MIC.y - MIC.radius,
  top: TOP + MIC.y + MIC.radius,
};
const body: { shapes: Shape[]; rooms: Room[]; controls: { name: string; room: Room }[] } = {
  shapes: populated(spec, PARTS),
  rooms: [
    { ...BOARD, x0: BOARD.x0, top: TOP + 1.6 },
    { ...MIC_ROOM, bottom: undefined },
    {
      x0: trimmer.x - TRIMMER.length / 2,
      x1: trimmer.x + TRIMMER.length / 2,
      z0: trimmer.z - TRIMMER.width / 2,
      z1: trimmer.z + TRIMMER.width / 2,
      top: TOP + TRIMMER.height + 2,
    },
    { x0: HEADER.x - 1.3, x1: JACK + PLUG, z0: MIDDLE - 2 * PITCH, z1: MIDDLE + 2 * PITCH, top: TOP + HEADER.y + 1.3 },
  ],
  controls: [{ name: CLAP, room: MIC_ROOM }],
};

/** Turned half round behind the breadboard, so that it still reads the right way up. */
const TURNED = BOARD.z0 + BOARD.z1;
const lead = (far: boolean): NonNullable<ModuleModel['lead']> =>
  endLead({ colors: WIRES, x: JACK + PLUG, y: TOP + HEADER.y, z: MIDDLE, turned: TURNED }, far);

/** How bright an LED has to be to be seen lit: the second has a tenth of the first's current. */
const SEEN = 0.004;

function lamps(): Live {
  const flat = new THREE.PlaneGeometry(1.35, 1.1).rotateX(-Math.PI / 2);
  const object = new THREE.Group();
  const each = LAMPS.map(({ at: [x, z], color }) => {
    const material = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    const mesh = new THREE.Mesh(flat, material);
    mesh.position.set(x, TOP + 0.66, z);
    mesh.visible = false;
    object.add(mesh);
    return mesh;
  });
  return {
    object,
    update({ lights }) {
      let changed = false;
      each.forEach((mesh, i) => {
        const on = (lights[i]?.brightness ?? 0) > SEEN;
        changed ||= on !== mesh.visible;
        mesh.visible = on;
      });
      return changed;
    },
    dispose() {
      flat.dispose();
      for (const mesh of each) mesh.material.dispose();
    },
  };
}

export const SOUND_SENSOR: ModuleModel = {
  ...body,
  lead: lead(false),
  live: lamps,
  far: {
    shapes: turnedShapes(body.shapes, TURNED),
    rooms: turnedRooms(body.rooms, TURNED),
    controls: body.controls.map(({ name, room }) => ({ name, room: turnedRooms([room], TURNED)[0] })),
    lead: lead(true),
    live: () => turnedLive(lamps(), TURNED),
  },
};
