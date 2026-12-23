// Four digits and a colon on a TM1637's board, lying on the desk beside the breadboard: the plugs of its lead go in at
// its right-hand end. The chip is on the underside, which keeps the board up off the desk.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import type { Tm1637 } from '../../engine/sim/modules/tm1637';
import { flatHaloMaterial } from '../glow';
import type { SpillLight } from '../grounding';
import { LED_HEX, WIRE_HEX } from '../materials';
import { block, mergeGeometries } from '../solids';
import {
  leadPath,
  PCB,
  pinX,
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
import { letters, populated, rounds, SILK, tracks, type Smd } from './smd';

const DESK = 2.7;
const TOP = DESK + PCB;
const BOARD = { x0: -34, x1: 8, z0: 9, z1: 33 };
const MIDDLE = (BOARD.z0 + BOARD.z1) / 2;
/** The display: its middle, and its white body, whose face is black. */
const FACE = { x: BOARD.x0 + 22.4, length: 30.2, width: 14, height: 7.3 };
const SHINES = TOP + FACE.height + 0.03;
/** Its pins bend over the edge of the board, and the plugs go on them lying down. */
const HEADER = { x: BOARD.x1 - 2.2, y: 1.3 };
const JACK = BOARD.x1 + 0.7;
const PINS = ['CLK', 'DIO', 'VCC', 'GND'];
const WIRES = [WIRE_HEX.yellow, WIRE_HEX.green, WIRE_HEX.red, WIRE_HEX.black];

// ---- its bars ----

/** A digit: how far apart they are, its width between the middles of its bars and its height, and how it leans. */
const DIGIT = { pitch: 7.55, width: 3.6, height: 8.2, bar: 1, gap: 0.14, lean: 0.14 };

/** The bars A to G of a digit about its middle, x to the right and z down the face. */
function bars(): THREE.Vector2[][] {
  const { width, height, bar, gap, lean } = DIGIT;
  const [x, z, t] = [width / 2, height / 2, bar / 2];
  const between = (x0: number, z0: number, x1: number, z1: number): THREE.Vector2[] => {
    const length = Math.hypot(x1 - x0, z1 - z0);
    const [dx, dz] = [(x1 - x0) / length, (z1 - z0) / length];
    return [
      [gap, 0],
      [gap + t, t],
      [length - gap - t, t],
      [length - gap, 0],
      [length - gap - t, -t],
      [gap + t, -t],
    ].map(([along, off]) => {
      const at = z0 + dz * along + dx * off;
      return new THREE.Vector2(x0 + dx * along - dz * off - lean * at, at);
    });
  };
  return [
    between(-x, -z, x, -z),
    between(x, -z, x, 0),
    between(x, 0, x, z),
    between(-x, z, x, z),
    between(-x, 0, -x, z),
    between(-x, -z, -x, 0),
    between(-x, 0, x, 0),
  ];
}
const digitX = (i: number): number => (i - 1.5) * DIGIT.pitch;

/** Everything that can light, about the middle of the face, and which bit of which digit lights it. */
function lamps(): { digit: number; bit: number; outline: THREE.Vector2[] }[] {
  const dot = (z: number): THREE.Vector2[] =>
    Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2;
      return new THREE.Vector2(0.68 * Math.cos(a) - DIGIT.lean * z, z + 0.68 * Math.sin(a));
    });
  return [
    ...[0, 1, 2, 3].flatMap((digit) =>
      bars().map((outline, bit) => ({
        digit,
        bit,
        outline: outline.map(({ x, y }) => new THREE.Vector2(x + digitX(digit), y)),
      })),
    ),
    // The colon is the second digit's point.
    ...[-2.4, 2.4].map((z) => ({ digit: 1, bit: 7, outline: dot(z) })),
  ];
}

const display: Smd = {
  x: FACE.x,
  z: MIDDLE,
  print(g) {
    const [w, d] = [FACE.length, FACE.width];
    g.fillStyle = '#e4e3de';
    g.fillRect(-w / 2, -d / 2, w, d);
    g.fillStyle = '#1c1c1e';
    g.fillRect(0.2 - w / 2, 0.2 - d / 2, w - 0.4, d - 0.4);
    // Dull, well below the lit ones.
    g.fillStyle = '#5f5d59';
    for (const { outline } of lamps()) {
      g.beginPath();
      outline.forEach(({ x, y }, i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.fill();
    }
  },
  build(put) {
    put.body(0xe0dfd9, block(FACE.length, FACE.height, FACE.width, 0, FACE.height / 2, 0, 0.12));
    put.face(FACE.length - 0.24, FACE.width - 0.24, FACE.height);
  },
};

/** The pins bent over the edge, with the lead's plugs on them. */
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
        // What shows in the windows of the plugs.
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
  corner: 1,
  hole: 2.2,
  holes: [BOARD.x0 + 2, BOARD.x1 - 2].flatMap((x) => [MIDDLE - 10, MIDDLE + 10].map((z) => [x, z] as const)),
  print(p: Print) {
    const { x0, x1, z0, z1 } = BOARD;
    const left = FACE.x - FACE.length / 2;
    tracks(
      p,
      '#1b6fb4',
      0.35,
      [
        [left + 2, z0 + 2.4],
        [left + 21, z0 + 2.4],
        [left + 23, z0 + 4.4],
      ],
      [
        [left + 2, MIDDLE - 2.4],
        [left - 2.6, MIDDLE - 2.4],
        [left - 3.4, MIDDLE - 1.6],
        [left - 3.4, MIDDLE - 0.6],
      ],
      [
        [left + 2, MIDDLE - 1.2],
        [left - 2, MIDDLE - 1.2],
      ],
    );
    rounds(p, '#dfe6ec', 0.3, [left + 2, z0 + 2.4], [left - 3.4, MIDDLE - 0.6], [x0 + 6, z1 - 1.6], [x1 - 9, z1 - 2]);
    p.outline(FACE.x - FACE.length / 2 - 0.3, MIDDLE - 7.3, FACE.x + FACE.length / 2 + 0.3, MIDDLE + 7.3);
    letters(p.g, '4-Digit Display', p.x(FACE.x - 1), p.z(z1 - 2.5), p.mm(1.5), SILK);
    const x = p.x(HEADER.x + 0.2);
    PINS.forEach((name, i) => letters(p.g, name, x, p.z(MIDDLE + [-7.4, -6, 6, 7.4][i]), p.mm(1), SILK));
  },
};

const body: { shapes: Shape[]; rooms: Room[] } = {
  shapes: populated(spec, [display, plugged]),
  rooms: [
    { ...BOARD, top: TOP + 0.4 },
    {
      x0: FACE.x - FACE.length / 2,
      x1: FACE.x + FACE.length / 2,
      z0: MIDDLE - FACE.width / 2,
      z1: MIDDLE + FACE.width / 2,
      top: SHINES,
    },
    {
      x0: HEADER.x - 1.3,
      x1: JACK + PLUG,
      z0: MIDDLE - 2 * PITCH,
      z1: MIDDLE + 2 * PITCH,
      top: TOP + HEADER.y + 1.3,
    },
  ],
};

// ---- its lead ----

/** Turned half round behind the breadboard, so that it still reads the right way up. */
const TURNED = BOARD.z0 + BOARD.z1;

/** The way each wire goes on from the breadboard's edge: down past the end of its plug, and round into it. */
function ends(pin: number, far: boolean): readonly At[] {
  const side = far ? -1 : 1;
  const z = MIDDLE + side * pinX(pin, PINS.length);
  const [x, y] = [side * (JACK + PLUG), TOP + HEADER.y];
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
        // Those that go further go higher, over the others.
        path: leadPath(
          lie,
          [pinX(lie.crossed ? 3 - i : i, PINS.length), PLUG, 0],
          ends(i, far),
          (far ? 3 - i : i) * 1.7,
        ),
      })),
    ),
  ],
});

// ---- lit ----

const WHITE = new THREE.Color(0xffffff);

function lit(): Live {
  const all = lamps();
  const geometry = mergeGeometries(
    all.map(({ outline }) =>
      new THREE.ShapeGeometry(new THREE.Shape(outline.map(({ x, y }) => new THREE.Vector2(x, -y)))).rotateX(
        -Math.PI / 2,
      ),
    ),
  )!.translate(FACE.x, SHINES, MIDDLE);
  const sizes = all.map(({ outline }) => outline.length);
  const colors = new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 4), 4);
  geometry.setAttribute('color', colors);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    toneMapped: false,
    depthWrite: false,
  });
  const lens = new THREE.Mesh(geometry, material);
  const plane = new THREE.PlaneGeometry(1, 1);
  const halo = new THREE.InstancedMesh(plane, flatHaloMaterial, 4);
  const place = new THREE.Matrix4();
  const red = new THREE.Color(LED_HEX.red);
  const tint = new THREE.Color(0);
  for (let i = 0; i < 4; i++) {
    halo.setMatrixAt(i, place.makeScale(17, 17, 17).setPosition(FACE.x + digitX(i), SHINES + 0.5, MIDDLE));
    halo.setColorAt(i, tint);
  }
  halo.frustumCulled = false;
  [lens.renderOrder, halo.renderOrder] = [6, 7];
  const object = new THREE.Group().add(lens, halo);
  object.visible = false;
  /** How much light each digit gives, 0 to 1. */
  const gives = [0, 0, 0, 0];
  let [shown, seq] = [null as Tm1637 | null, -1];
  return {
    object,
    update({ state }) {
      const m = state as Tm1637 | null;
      if (m === shown && (!m || m.seq === seq)) return false;
      const was = object.visible;
      [shown, seq] = [m, m?.seq ?? -1];
      const level = m?.level ?? 0;
      tint
        .copy(red)
        .multiplyScalar(0.55 + 0.6 * level)
        .lerp(WHITE, 0.07 * level);
      gives.fill(0);
      let at = 0;
      all.forEach(({ digit, bit }, k) => {
        const on = m ? (m.shown[digit] >> bit) & 1 : 0;
        if (on) gives[digit] += level / 8;
        for (let i = 0; i < sizes[k]; i++) colors.setXYZW(at++, tint.r, tint.g, tint.b, on);
      });
      colors.needsUpdate = true;
      gives.forEach((much, i) => halo.setColorAt(i, tint.copy(red).multiplyScalar(0.4 * much)));
      halo.instanceColor!.needsUpdate = true;
      object.visible = gives.some((much) => much > 0);
      return was || object.visible;
    },
    lights: () =>
      gives.flatMap((much, i): SpillLight[] =>
        object.visible && much
          ? [
              {
                at: new THREE.Vector3(FACE.x + digitX(i), SHINES + 2.5, MIDDLE),
                color: red.clone().multiplyScalar(0.45 * much),
                reach: 70,
                clear: 9,
              },
            ]
          : [],
      ),
    dispose() {
      geometry.dispose();
      material.dispose();
      plane.dispose();
      halo.dispose();
    },
  };
}

export const CLOCK_DISPLAY: ModuleModel = {
  ...body,
  lead: lead(false),
  live: lit,
  far: {
    shapes: turnedShapes(body.shapes, TURNED),
    rooms: turnedRooms(body.rooms, TURNED),
    lead: lead(true),
    live: () => turnedLive(lit(), TURNED),
  },
};
