// The ZS-042 clock board. Its pins are bent over, so it stands on its end in a breadboard: the chips face you, and
// the coin cell that keeps the clock going is in its holder on the back.

import * as THREE from 'three';
import { canvasFont } from '../../fonts';
import { grounded } from '../grounding';
import { epoxyMaterial, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, turned } from '../solids';
import { canvas2d, toTexture } from '../textures';
import {
  once,
  PCB,
  PCB_COLORS,
  PCB_TOP,
  pinX,
  plain,
  type BoardSpec,
  type Live,
  type ModuleModel,
  type Shape,
} from './kit';
import {
  capacitor,
  chip,
  glassDiode,
  joint,
  lamp,
  led,
  letters,
  moved,
  pack,
  pads,
  populated,
  resistor,
  rounds,
  row,
  SILK,
  together,
  TRACK,
  tracks,
} from './smd';

const PINS = ['32K', 'SQW', 'SCL', 'SDA', 'VCC', 'GND'];
/** The other end's four holes, for going on to another board. */
const ON = ['SCL', 'SDA', 'VCC', 'GND'];
/** The metal round a hole in the board, and the hole. */
const RING = '#c9ccd1';
const EMPTY = '#23272c';
/** Its edges, seen from the front, x from the middle of its pins and y up from its foot. */
const BOARD = { x0: -11.5, x1: 10.5, top: 38, foot: 0.35 };
/** Its front face, behind the pins. */
const FACE = -1.27;

// Laid out as it's seen from the front, its foot at z = 0 and up it towards -z, and stood up when it's all there.
const SPEC: BoardSpec = {
  x0: BOARD.x0,
  x1: BOARD.x1,
  z0: -BOARD.top,
  z1: 0,
  color: 'cobalt',
  pins: PINS,
  names: 'none',
  corner: 1,
  hole: 2.3,
  holes: [
    [-9.9, -7.2],
    [8.8, -7.2],
    [-9.9, -33.9],
  ],
  print(p) {
    const { g } = p;
    tracks(
      p,
      TRACK,
      0.32,
      [
        [pinX(3, 6), -2],
        [pinX(3, 6), -9.5],
        [2.6, -11.5],
        [2.6, -30],
        [-1, -34],
        [-1.27, -36.4],
      ],
      [
        [pinX(2, 6), -2],
        [pinX(2, 6), -8],
        [-2.6, -10.5],
        [-2.6, -12],
      ],
      [
        [pinX(1, 6), -2],
        [pinX(1, 6), -9],
        [-6, -11],
      ],
      [
        [pinX(0, 6), -2],
        [pinX(0, 6), -6.5],
        [-8.6, -9.5],
        [-10.6, -11],
        [-10.6, -27.5],
        [-9, -29],
      ],
      [
        [pinX(2, 6), -4],
        [3.4, -9.6],
        [3.4, -29],
        [0.6, -32],
        [-3.81, -34.6],
        [-3.81, -36.4],
      ],
      [
        [8.8, -21],
        [9.6, -22],
        [9.6, -28],
        [8.6, -29],
      ],
      [
        [8.4, -34],
        [9.4, -35],
        [9.4, -37],
        [5, -37],
        [3.81, -36.4],
      ],
    );
    tracks(
      p,
      TRACK,
      1,
      [
        [pinX(4, 6), -2],
        [pinX(4, 6), -12],
      ],
      [
        [pinX(5, 6), -2],
        [pinX(5, 6), -11],
      ],
    );
    // A thin line round each screw hole, over the metal it has on some boards.
    rounds(p, PCB_COLORS.cobalt, 1.95, ...SPEC.holes!);
    rounds(p, SILK, 1.64, ...SPEC.holes!);
    rounds(p, PCB_COLORS.cobalt, 1.46, ...SPEC.holes!);
    PINS.forEach((name, i) => p.text(name, pinX(i, 6), -4.95, 1.5, -Math.PI / 2));
    p.outline(-7.9, -2.75, 7.9, 0.4, 0.18);
    // The four holes at the top, each with its ring.
    ON.forEach((name, i) => {
      const x = pinX(i, 4);
      p.text(name, x, -33.1, 1.35, -Math.PI / 2);
      rounds(p, RING, 0.85, [x, -36.35]);
      rounds(p, EMPTY, 0.48, [x, -36.35]);
    });
    p.outline(-5.08, -37.6, 0, -35.1, 0.18);
    p.outline(0, -37.6, 5.08, -35.1, 0.18);
    p.text('POWER', -10.15, -13.6, 1.35, -Math.PI / 2);
    g.fillStyle = SILK;
    g.fillRect(p.x(3.15), p.z(-30.4), p.mm(2.3), p.mm(7.6));
    g.save();
    g.translate(p.x(4.3), p.z(-26.6));
    g.rotate(-Math.PI / 2);
    g.scale(p.mm(1), p.mm(1));
    letters(g, 'DS3231', 0, 0, 1.6, PCB_COLORS.cobalt);
    g.restore();
    ['A0', 'A1', 'A2'].forEach((name, i) => p.text(name, 9.75, -29.2 - i * 1.8, 1.05, -Math.PI / 2));
  },
};

/** How far up the middle of the holder is. */
const CELL_UP = 21.4;

const PARTS = [
  led([-7.8, -13.4, 1], '1206', [4.4, 2.3]),
  resistor([-5.15, -13.4, 1], '1206', '102', [4.4, 2.3]),
  capacitor([-2.55, -13.4, 1], '1206', [4.4, 2.3]),
  capacitor([0, -13.4, 1], '1206', [4.4, 2.3]),
  pack([3.6, -13.6], '472', [3.7, 3.4]),
  pack([7.65, -13.6], '472', [3.7, 3.4]),
  chip([-4.3, -22, 1], {
    length: 10.3,
    width: 7.5,
    height: 2.4,
    span: 10.3,
    pitch: 1.27,
    legs: [row(8), row(8)],
    marks: ['DS3231SN', '1145A4'],
    mark: 1.35,
    dot: true,
  }),
  chip([6.9, -19.6, 1], {
    length: 4.9,
    width: 3.9,
    height: 1.6,
    span: 6,
    pitch: 1.27,
    legs: [row(4), row(4)],
    marks: ['24C32N', 'SU27 D'],
    mark: 0.9,
    dot: true,
  }),
  glassDiode([-5, -28.8], [5.4, 2]),
  resistor([-7.1, -32.4, 1], '1206', '201', [4.4, 2.3]),
  ...[0, 1, 2].map((i) => pads([7.6, -29.2 - i * 1.8], 2, 1.35, 1, 1, [3.1, 1.6])),
  // The legs of the coin cell's holder.
  joint([-0.4, -9.1], 1),
  joint([-0.5, -29.1]),
];

/** Stands it up: its front to you, its foot on the breadboard. */
const STAND = new THREE.Matrix4()
  .makeTranslation(0, BOARD.foot, FACE - PCB_TOP)
  .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));

/** Things on its back: x and y from the middle of the holder as seen from behind, z out from the board. */
const BEHIND = new THREE.Matrix4()
  .makeTranslation(-0.5, BOARD.foot + CELL_UP, FACE - PCB)
  .multiply(new THREE.Matrix4().makeRotationY(Math.PI));

const HOLDER = { across: 23, wall: 1.1, deep: 5.2, floor: 1.1 };
const CELL = { across: 20, thick: 3.2 };
/** Where the clip that holds the cell in is, down from the middle, by the pins. */
const CLIP = { y: -11.3, width: 7.6, height: 4.4, deep: 5.4 };

const holder = (): THREE.BufferGeometry => {
  const r = HOLDER.across / 2;
  const inner = r - HOLDER.wall;
  const tub = turned(
    [
      [r, 0],
      [r, HOLDER.deep - 0.2],
      [r - 0.2, HOLDER.deep],
      [inner + 0.15, HOLDER.deep],
      [inner, HOLDER.deep - 0.15],
      [inner, HOLDER.floor],
      [0.001, HOLDER.floor],
    ],
    56,
  ).rotateX(Math.PI / 2);
  const tabs = [0.62, Math.PI - 0.62].map((a) =>
    block(3, 0.7, 0.7, 0, inner - 0.2, HOLDER.deep - 0.35, 0.1).rotateZ(a - Math.PI / 2),
  );
  const clip = [
    block(CLIP.width, CLIP.height, 1, 0, CLIP.y, 0.5),
    block(1.2, CLIP.height, CLIP.deep, -CLIP.width / 2 + 0.6, CLIP.y, CLIP.deep / 2),
    block(1.2, CLIP.height, CLIP.deep, CLIP.width / 2 - 0.6, CLIP.y, CLIP.deep / 2),
    block(CLIP.width, 0.9, CLIP.deep, 0, CLIP.y - CLIP.height / 2 + 0.45, CLIP.deep / 2),
  ];
  return mergeGeometries([tub, ...tabs, ...clip])!;
};

/** Its springs: two fingers in the bottom that press on the cell, and the clip on its edge that joins the + side. */
const springs = (): THREE.BufferGeometry =>
  mergeGeometries([
    ...[-0.75, 0.75].map((x) =>
      block(0.9, 9, 0.22, x, 0.8, 0)
        .rotateX(0.13)
        .translate(0, 0, HOLDER.floor + 0.9),
    ),
    block(2.6, 2, 0.22, 0, 5.4, HOLDER.floor + 0.25),
    ...[-1.7, 1.7].map((x) => block(1.4, 3.4, 0.3, x, CLIP.y + 0.3, HOLDER.deep - 0.9)),
    block(4.8, 0.3, 3, 0, CLIP.y + 1.9, HOLDER.deep - 2.2),
  ])!;

/** The back of the board, with the names by the pins there too. */
const back = (): Shape[] => {
  const spec: BoardSpec = {
    ...SPEC,
    x0: -BOARD.x1,
    x1: -BOARD.x0,
    holes: SPEC.holes!.map(([x, z]) => [-x, z]),
    print(p) {
      rounds(p, PCB_COLORS.cobalt, 2, ...spec.holes!);
      tracks(
        p,
        TRACK,
        0.32,
        ...PINS.map((_, i): [number, number][] => [
          [-pinX(i, 6), -1.6],
          [-pinX(i, 6), -8 - i * 0.7],
          [-pinX(i, 6) * 1.25, -12],
        ]),
        ...ON.map((_, i): [number, number][] => [
          [-pinX(i, 4), -36.35],
          [-pinX(i, 4) * 1.9, -32],
        ]),
      );
      rounds(p, RING, 1, ...PINS.map((_, i): [number, number] => [-pinX(i, 6), -1.6]));
      PINS.forEach((name, i) => p.text(name, -pinX(i, 6), -4.6, 1.35, -Math.PI / 2));
      const on = ON.map((_, i): [number, number] => [pinX(i, 4), -36.35]);
      rounds(p, RING, 0.85, ...on);
      rounds(p, EMPTY, 0.48, ...on);
    },
  };
  const under = new THREE.Matrix4()
    .makeTranslation(0, BOARD.foot, FACE - PCB)
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    .multiply(new THREE.Matrix4().makeTranslation(0, -PCB_TOP, 0));
  return moved(
    populated(spec, []).filter((s) => s.name === 'print'),
    under,
  ).map((s) => ({ ...s, name: 'back' }));
};

/** Its pins, bent at right angles: through the board, and down in front of it. */
const pins = (): THREE.BufferGeometry =>
  mergeGeometries(
    PINS.flatMap((_, i) => {
      const x = pinX(i, 6);
      return [
        block(0.64, 2.6 + HOLE_DEPTH, 0.64, x, (2.6 - HOLE_DEPTH) / 2, 0),
        block(0.64, 0.64, 1.6, x, BOARD.foot + 2.5, -0.5),
        turned(
          [
            [0.95, 0],
            [0.62, 0.3],
            [0.42, 1],
            [0.001, 1.15],
          ],
          12,
        )
          .rotateX(-Math.PI / 2)
          .translate(x, BOARD.foot + 1.6, FACE - PCB),
      ];
    }),
  )!;

/** The coin cell, its + side out: stamped steel, brushed the one way. */
const cellFace = once(() => {
  const size = 640;
  const [canvas, g] = canvas2d(size, size);
  g.fillStyle = '#c9cbcd';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = i % 2 ? 'rgba(255, 255, 255, 0.10)' : 'rgba(70, 74, 80, 0.07)';
    g.fillRect(0, Math.random() * size, size, 1 + Math.random() * 1.5);
  }
  g.strokeStyle = 'rgba(80, 84, 90, 0.4)';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(size / 2, size / 2, size * 0.445, 0, Math.PI * 2);
  g.stroke();
  const stamped = (words: string, y: number, px: number): void => {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = canvasFont('label', 600, px);
    g.fillStyle = 'rgba(255, 255, 255, 0.7)';
    g.fillText(words, size / 2 + 2, y + 2);
    g.fillStyle = '#7d8186';
    g.fillText(words, size / 2, y);
  };
  stamped('+', size * 0.2, 150);
  stamped('CR2032', size * 0.45, 110);
  stamped('LITHIUM BATTERY', size * 0.62, 50);
  stamped('3 V', size * 0.76, 74);
  return grounded(new THREE.MeshStandardMaterial({ map: toTexture(canvas), metalness: 0.75, roughness: 0.38 }));
});
const steel = once(() => grounded(new THREE.MeshStandardMaterial({ color: 0xc9cbcd, metalness: 0.9, roughness: 0.3 })));

/** Its cell, which can be taken out (`ModuleDef.senses`). */
function cell(): Live {
  const r = CELL.across / 2;
  const can = turned(
    [
      [0.001, 0],
      [r - 0.9, 0],
      [r - 0.9, 0.5],
      [r - 0.1, 0.6],
      [r, 0.8],
      [r, CELL.thick - 0.35],
      [r - 0.35, CELL.thick],
      [0.001, CELL.thick],
    ],
    48,
  ).rotateX(Math.PI / 2);
  const face = new THREE.CircleGeometry(r - 0.35, 48).translate(0, 0, CELL.thick + 0.02);
  const object = new THREE.Group();
  object.add(new THREE.Mesh(can, steel()), new THREE.Mesh(face, cellFace()));
  for (const mesh of object.children) mesh.castShadow = mesh.receiveShadow = true;
  object.applyMatrix4(BEHIND.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, HOLDER.floor + 0.6)));
  return {
    object,
    update({ around }) {
      const there = !!around.cell;
      if (object.visible === there) return false;
      object.visible = there;
      return 'moved';
    },
    dispose() {
      can.dispose();
      face.dispose();
    },
  };
}

const flipped = (make: () => THREE.BufferGeometry) => () => make().applyMatrix4(BEHIND);

export const DS3231: ModuleModel = {
  shapes: [
    ...moved(
      populated(SPEC, PARTS).filter((s) => s.name !== 'header' && s.name !== 'pins'),
      STAND,
    ),
    ...back(),
    {
      name: 'header',
      material: epoxyMaterial,
      geometry: () => block(6 * 2.54, 2.5, 2.5, 0, BOARD.foot + 1.3, 0),
    },
    { name: 'pins', material: tinMaterial, geometry: pins },
    { name: 'holder', material: plain('#26272a', 0.5), geometry: flipped(holder) },
    { name: 'springs', material: tinMaterial, geometry: flipped(springs) },
  ],
  rooms: [
    // The board on its edge, with the chips in front of it higher up, and the header at its foot.
    { x0: BOARD.x0, x1: BOARD.x1, z0: FACE - PCB - 0.3, z1: FACE, top: BOARD.foot + BOARD.top },
    { x0: -9.5, x1: 9.8, z0: FACE, z1: 1.4, top: 34, bottom: 10 },
    { x0: -7.62, x1: 7.62, z0: -1.25, z1: 1.25, top: 3 },
    // The holder, with the clip at the foot of it.
    { x0: -12.1, x1: 11.1, z0: FACE - PCB - 5.5, z1: FACE - PCB, top: 34, bottom: 10 },
    { x0: -4.4, x1: 3.4, z0: FACE - PCB - 5.5, z1: FACE - PCB, top: 14, bottom: 8.1 },
  ],
  live: () =>
    together(
      cell(),
      lamp({
        at: new THREE.Vector3(-7.8, BOARD.foot + 13.4, FACE + 0.36),
        size: [1.64, 1.7, 0.68],
        color: 0xff3524,
        out: new THREE.Vector3(0, 0, 1),
        on: ({ state }) => !!state,
      }),
    ),
};
