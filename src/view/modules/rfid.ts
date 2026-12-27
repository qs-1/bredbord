// An RC522 lying on the desk beside the breadboard: a blue board with its aerial round the edge of one end, its chip and
// its pins at the other. In front of it lie a white card and a blue key fob, until one of them is held to the aerial.
//
// Its size and where everything on it is are from Handson's drawing of the board; a card's size is ISO/IEC 7810's.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { HELD } from '../../engine/sim/modules/rc522';
import { WIRE_HEX } from '../materials';
import { block } from '../solids';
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
} from './kit';
import { capacitor, chip, led, letters, populated, resistor, rounds, SILK, type Smd } from './smd';

const DESK = 1.6;
const TOP = DESK + PCB;
/** 59.5 × 39 mm. */
const BOARD = { x0: -51, x1: 8.5, z0: 11, z1: 50 };
const at = (x: number, z: number): [x: number, z: number] => [BOARD.x0 + x, BOARD.z0 + z];
/** The middle of its aerial. */
const AERIAL = at(19.6, 19.6);
const HEADER = { x: BOARD.x1 - 1.7, z: BOARD.z0 + 19.9, y: 1.3 };
const JACK = BOARD.x1 + 0.7;
const PINS = ['3.3V', 'RST', 'GND', 'IRQ', 'MISO', 'MOSI', 'SCK', 'SDA'];
const WIRES = [
  ...[WIRE_HEX.red, WIRE_HEX.white, WIRE_HEX.black, WIRE_HEX.orange],
  ...[WIRE_HEX.green, WIRE_HEX.blue, WIRE_HEX.yellow, WIRE_HEX.purple],
];
const LAMP = at(56.1, 4.8);
/** Ten turns of copper look like a band from here, so it has four. */
const TURNS = 4;

const CARD = { x: 85.6, z: 54, thick: 0.8, corner: 3.2 };
const FOB = { radius: 15.5, length: 41, thick: 5 };
/** Where the two lie when neither's held to it: in front of it, or behind it when it's behind the breadboard. */
const restsOf = (far: boolean): Record<'card' | 'fob', { x: number; y: number; z: number }> => ({
  card: { x: BOARD.x0 + CARD.x / 2, z: far ? BOARD.z0 - 6 - CARD.z / 2 : BOARD.z1 + 6 + CARD.z / 2, y: 0.05 },
  fob: {
    x: BOARD.x0 + CARD.x + 8 + FOB.radius,
    z: far ? BOARD.z0 - 8 - FOB.length + FOB.radius : BOARD.z1 + 8 + FOB.radius,
    y: 0.05,
  },
});
/** And where either is while it's held to it: over the tallest things there. */
const holdsOf = (far: boolean): Record<'card' | 'fob', { x: number; y: number; z: number }> => ({
  // Clear of the breadboard, which is behind it, or in front.
  card: { x: AERIAL[0] - 9, z: far ? BOARD.z1 + 2 - CARD.z / 2 : BOARD.z0 + 2 + CARD.z / 2, y: TOP + 4.2 },
  fob: { x: AERIAL[0], z: AERIAL[1], y: TOP + 1.4 },
});

const crystal: Smd = {
  x: at(51.6, 36.4)[0],
  z: at(51.6, 36.4)[1],
  print(g) {
    letters(g, '27.120', 0, 0, 1.5, '#7f8388');
  },
  build(put) {
    const s = new THREE.Shape();
    const [half, r] = [3.4, 1.75];
    s.moveTo(-half, -r)
      .lineTo(half, -r)
      .absarc(half, 0, r, -Math.PI / 2, Math.PI / 2, false);
    s.lineTo(-half, r).absarc(-half, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);
    const can = new THREE.ExtrudeGeometry(s, { depth: 2.9, bevelEnabled: true, bevelSize: 0.3, bevelThickness: 0.3 });
    put.metal(can.rotateX(-Math.PI / 2).translate(0, 0.3, 0));
    put.face(6.4, 2, 3.5);
  },
};

const plugged: Smd = {
  x: HEADER.x,
  z: HEADER.z,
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

const spec: BoardSpec = {
  ...BOARD,
  color: 'cobalt',
  pins: [],
  desk: DESK,
  hole: 3.2,
  holes: [at(6.8, 7), at(6.8, 32.1), at(43.9, 2.6), at(43.9, 36.7)],
  print(p: Print) {
    const { g } = p;
    // The aerial, under the paint.
    g.strokeStyle = '#2f77bd';
    g.lineWidth = p.mm(0.75);
    for (let k = 0; k < TURNS; k++) {
      const by = 1.3 + k * 1.25;
      const [[x0, z0], [x1, z1]] = [at(by, by), at(38 - by, 39 - by)];
      g.beginPath();
      g.roundRect(p.x(x0), p.z(z0), p.mm(x1 - x0), p.mm(z1 - z0), p.mm(Math.max(1, 4 - k)));
      g.stroke();
    }
    // The waves printed over it.
    g.strokeStyle = SILK;
    g.lineWidth = p.mm(0.45);
    const [x, z] = [p.x(AERIAL[0]), p.z(AERIAL[1])];
    for (let k = 1; k <= 6; k++)
      for (const up of [-Math.PI / 2, Math.PI / 2]) {
        g.beginPath();
        g.arc(x, z, p.mm(1 + k * 2.1), up - 0.8, up + 0.8);
        g.stroke();
      }
    rounds(p, SILK, 0.55, AERIAL);
    letters(g, 'RFID-RC522', p.x(at(7.3, 0)[0]), p.z(AERIAL[1]), p.mm(2.7), SILK, -Math.PI / 2);
    PINS.forEach((name, i) =>
      letters(g, name, p.x(HEADER.x - 2.9), p.z(HEADER.z + pinX(i, PINS.length)), p.mm(1.15), SILK),
    );
  },
};

const across = (x: number, z: number): [number, number, number] => [...at(x, z), 1];
const PARTS: readonly Smd[] = [
  crystal,
  plugged,
  chip([...at(47.6, 19.7)], {
    length: 5,
    width: 5,
    height: 0.9,
    span: 5.1,
    pitch: 0.5,
    legs: [
      [-3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5],
      [-3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5],
    ],
    marks: ['MFRC522', 'NXP'],
    mark: 0.85,
    dot: true,
  }),
  ...[12.4, 15.3, 18.2, 21.1, 24, 26.9].map((z) => capacitor(at(34.4 + 6, z), '0603', [2.6, 1.6])),
  led(across(56.1, 4.8), '0603', [2.6, 1.6]),
  resistor(across(53.1, 4.8), '0603', '102', [2.6, 1.6]),
  ...[50.3, 47.4].map((x) => capacitor(across(x, 4.8), '0603', [2.6, 1.6], '#2b2c30')),
  capacitor(across(51.6, 11.9), '0603', [2.6, 1.6]),
  resistor(across(48.9, 11.9), '0603', '103', [2.6, 1.6]),
  ...[46.2, 43.5].map((x) => capacitor(across(x, 11.9), '0603', [2.6, 1.6])),
  capacitor(across(51.6, 27.6), '0603', [2.6, 1.6]),
  ...[48.9, 46.2].map((x) => resistor(across(x, 27.6), '0603', '102', [2.6, 1.6])),
  capacitor(across(43.5, 27.6), '0603', [2.6, 1.6]),
  ...[49.3, 54.9].map((x) => capacitor(at(x, 32.6), '0603', [2.6, 1.6])),
];

const roomOf = ({ x, z, y }: { x: number; z: number; y: number }, w: number, d: number, h: number): Room => ({
  ...{ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 },
  ...{ bottom: y, top: y + h },
});

type Control = NonNullable<ModuleModel['controls']>[number];
const shapes = populated(spec, PARTS);
function bodyOf(far: boolean): { rooms: Room[]; controls: Control[] } {
  const rests = restsOf(far);
  const card = roomOf(rests.card, CARD.x, CARD.z, CARD.thick);
  const middle = { ...rests.fob, z: rests.fob.z + FOB.length / 2 - FOB.radius };
  const fob = roomOf(middle, 2 * FOB.radius, FOB.length, FOB.thick);
  return {
    rooms: [
      { ...BOARD, top: TOP + 1 },
      { x0: crystal.x - 5.4, x1: crystal.x + 5.4, z0: crystal.z - 2, z1: crystal.z + 2, top: TOP + 3.6 },
      {
        ...{ x0: HEADER.x - 1.3, x1: JACK + PLUG, z0: HEADER.z - 4 * PITCH, z1: HEADER.z + 4 * PITCH },
        top: TOP + HEADER.y + 1.3,
      },
      { ...card, bottom: undefined },
      { ...fob, bottom: undefined },
    ],
    controls: [
      { name: 'card', room: card, sets: { key: 'held', to: HELD.card } },
      { name: 'fob', room: fob, sets: { key: 'held', to: HELD.fob } },
      {
        name: 'held',
        room: { ...BOARD, x1: BOARD.x0 + 38, bottom: TOP, top: holdsOf(far).card.y + CARD.thick },
        sets: { key: 'held', to: HELD.nothing },
      },
    ],
  };
}

/** Turned half round behind the breadboard, so that it still reads the right way up. */
const TURNED = BOARD.z0 + BOARD.z1;
const lead = (far: boolean): NonNullable<ModuleModel['lead']> =>
  endLead({ colors: WIRES, x: JACK + PLUG, y: TOP + HEADER.y, z: HEADER.z, turned: TURNED }, far);

function rounded(w: number, d: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(r - w / 2, -d / 2);
  s.lineTo(w / 2 - r, -d / 2).absarc(w / 2 - r, r - d / 2, r, -Math.PI / 2, 0, false);
  s.lineTo(w / 2, d / 2 - r).absarc(w / 2 - r, d / 2 - r, r, 0, Math.PI / 2, false);
  s.lineTo(r - w / 2, d / 2).absarc(r - w / 2, d / 2 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w / 2, r - d / 2).absarc(r - w / 2, r - d / 2, r, Math.PI, (3 * Math.PI) / 2, false);
  return s;
}

/** The fob from above: round, and drawn out towards you to where its ring goes through. */
function fob(): { plastic: THREE.BufferGeometry; ring: THREE.BufferGeometry } {
  const { radius: r, length, thick } = FOB;
  const small = 5;
  const end = length - r - small;
  // Where a straight side leaves the big circle for the small one.
  const turn = Math.asin((r - small) / end);
  const s = new THREE.Shape();
  s.absarc(0, 0, r, -turn, Math.PI + turn, false);
  s.absarc(0, -end, small, Math.PI + turn, 2 * Math.PI - turn, false);
  s.closePath();
  s.holes.push(new THREE.Path().absellipse(0, -end - 0.6, 2, 2, 0, Math.PI * 2));
  const bevel = { bevelEnabled: true, bevelSize: 1, bevelThickness: 1, bevelOffset: -1, bevelSegments: 4 };
  const plastic = new THREE.ExtrudeGeometry(s, { depth: thick - 2, curveSegments: 40, ...bevel });
  return {
    plastic: plastic.rotateX(-Math.PI / 2).translate(0, 1, 0),
    ring: new THREE.TorusGeometry(6.5, 0.6, 8, 40)
      .rotateX(-Math.PI / 2 + 0.3)
      .translate(0, thick / 2, end + 0.6 + 6.5 - 0.4),
  };
}

const POWER = new THREE.MeshBasicMaterial({ color: 0xff5a4a, toneMapped: false });

function held(far: boolean): Live {
  const [rests, holds] = [restsOf(far), holdsOf(far)];
  const white = new THREE.ExtrudeGeometry(rounded(CARD.x, CARD.z, CARD.corner), {
    ...{ depth: CARD.thick, bevelEnabled: false, curveSegments: 10 },
  }).rotateX(-Math.PI / 2);
  const { plastic, ring } = fob();
  const card = new THREE.Group().add(new THREE.Mesh(white, plain('#f3f3f0', 0.45, 0, 'foot')));
  const key = new THREE.Group().add(
    new THREE.Mesh(plastic, plain('#1f5fae', 0.4, 0, 'foot')),
    new THREE.Mesh(ring, plain('#c3c7cc', 0.3, 1, 'foot')),
  );
  for (const mesh of [...card.children, ...key.children]) mesh.castShadow = mesh.receiveShadow = true;
  const lamp = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 1).rotateX(-Math.PI / 2), POWER);
  lamp.position.set(LAMP[0], TOP + 0.66, LAMP[1]);
  const object = new THREE.Group().add(card, key, lamp);
  let shown = '';
  return {
    object,
    update({ around, lights }) {
      const [what, on] = [around.held ?? 0, (lights[0]?.brightness ?? 0) > 0.02];
      const now = `${what} ${on}`;
      if (now === shown) return false;
      const moved = !shown.startsWith(`${what} `);
      shown = now;
      const place = (which: THREE.Group, name: 'card' | 'fob'): void => {
        const { x, y, z } = (what === HELD[name] ? holds : rests)[name];
        which.position.set(x, y, z);
      };
      place(card, 'card');
      place(key, 'fob');
      lamp.visible = on;
      return moved ? 'moved' : true;
    },
    dispose() {
      for (const g of [white, plastic, ring, lamp.geometry]) g.dispose();
    },
  };
}

const behind = bodyOf(true);
export const RFID: ModuleModel = {
  shapes,
  ...bodyOf(false),
  lead: lead(false),
  live: () => held(false),
  far: {
    shapes: turnedShapes(shapes, TURNED),
    rooms: turnedRooms(behind.rooms, TURNED),
    controls: behind.controls.map((control) => ({ ...control, room: turnedRooms([control.room], TURNED)[0] })),
    lead: lead(true),
    live: () => turnedLive(held(true), TURNED),
  },
};
