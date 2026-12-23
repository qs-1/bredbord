// A DHT22 or a DHT11 on the small black board they're sold on, standing on its bent pins with the sensor facing you: a
// box of white or blue plastic with a grille of square windows, open at the sides too, and the works dark behind it.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import { tube } from '../geometry';
import { epoxyMaterial, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries } from '../solids';
import { canvas2d, toTexture } from '../textures';
import { once, PCB, PCB_TOP, pinX, plain, type BoardSpec, type ModuleModel, type Print, type Shape } from './kit';
import { capacitor, joint, moved, populated, resistor, rounds, tracks } from './smd';

/**
 * The board: half its width, how tall it is, how far its foot is off the breadboard, and its two faces. It stands on
 * its bent pins, high enough for one wire lying over another to go under it.
 */
const BOARD = { half: 6.5, tall: 28.5, foot: 2 };
const FACE = -3.7;
const BACK = FACE - PCB;
/** Up the board: the middle of its pins' plastic, its screw hole, the sensor's four legs, and the sensor's foot. */
const PINS_UP = 1.25;
const HOLE_UP = 7.2;
const LEGS_UP = 10.4;
const SENSOR_UP = 12;
const TRACK = '#2b2d31';

interface Sensor {
  color: string;
  /** Its box, and where its back is. */
  width: number;
  height: number;
  back: number;
  front: number;
  /** The windows: where their columns and rows are, from the middle and up from its foot, and half their size. */
  columns: readonly number[];
  rows: readonly number[];
  window: readonly [number, number];
  /** The rows that go on round the sides as slots, the columns that do over the top, and how far in they come. */
  sides: readonly number[];
  top: readonly number[];
  slot: readonly [side: number, top: number];
  /** The ear it's screwed down by, over the top: how high, how wide at its end, and how thick. */
  ear?: { height: number; width: number; thick: number };
  /** What's marked on it. */
  marks: readonly string[];
}

/** The plate with the windows in it, how far down behind it the works are, and how thick the sides are. */
const PLATE = 1.3;
const WORKS = 2.5;
const SIDE = 1.1;
const CORNER = 0.7;

/** Its outline from the front, its foot at y = 0, cut in where the slots are. */
function outline({ width, height, sides, top, slot, window: [halfW, halfH] }: Sensor, cut = true): THREE.Shape {
  const s = new THREE.Shape();
  const w = width / 2;
  const [inSide, inTop] = [w - slot[0], height - slot[1]];
  s.moveTo(CORNER - w, 0)
    .lineTo(w - CORNER, 0)
    .quadraticCurveTo(w, 0, w, CORNER);
  if (cut)
    for (const y of sides)
      s.lineTo(w, y - halfH)
        .lineTo(inSide, y - halfH)
        .lineTo(inSide, y + halfH)
        .lineTo(w, y + halfH);
  s.lineTo(w, height - CORNER).quadraticCurveTo(w, height, w - CORNER, height);
  if (cut)
    for (const x of [...top].reverse())
      s.lineTo(x + halfW, height)
        .lineTo(x + halfW, inTop)
        .lineTo(x - halfW, inTop)
        .lineTo(x - halfW, height);
  s.lineTo(CORNER - w, height).quadraticCurveTo(-w, height, -w, height - CORNER);
  if (cut)
    for (const y of [...sides].reverse())
      s.lineTo(-w, y + halfH)
        .lineTo(-inSide, y + halfH)
        .lineTo(-inSide, y - halfH)
        .lineTo(-w, y - halfH);
  s.lineTo(-w, CORNER).quadraticCurveTo(-w, 0, CORNER - w, 0);
  return s;
}

/** The sides between the plate and the solid back, in pieces from slot to slot, seen from the front. */
function teeth(sensor: Sensor): THREE.Shape[] {
  const { width, height, sides, top, rows, window: win } = sensor;
  const w = width / 2;
  const [halfW, halfH] = win;
  const foot = rows[0] - halfH - 0.6;
  const out: THREE.Shape[] = [];
  const box = (x0: number, y0: number, x1: number, y1: number): void =>
    void out.push(new THREE.Shape().moveTo(x0, y0).lineTo(x1, y0).lineTo(x1, y1).lineTo(x0, y1));
  // Solid below the windows.
  const s = new THREE.Shape();
  s.moveTo(CORNER - w, 0)
    .lineTo(w - CORNER, 0)
    .quadraticCurveTo(w, 0, w, CORNER);
  out.push(
    s
      .lineTo(w, foot)
      .lineTo(-w, foot)
      .lineTo(-w, CORNER)
      .quadraticCurveTo(-w, 0, CORNER - w, 0),
  );
  let from = foot;
  for (const y of sides) {
    for (const side of [-1, 1])
      box(Math.min(side * w, side * (w - SIDE)), from, Math.max(side * w, side * (w - SIDE)), y - halfH);
    from = y + halfH;
  }
  // The two top corners, down to the last slot at the side and in to the first over the top.
  const inner = top.length ? Math.max(...top) + halfW : 0;
  for (const side of [-1, 1]) {
    const c = new THREE.Shape();
    c.moveTo(side * w, from)
      .lineTo(side * w, height - CORNER)
      .quadraticCurveTo(side * w, height, side * (w - CORNER), height)
      .lineTo(side * inner, height)
      .lineTo(side * inner, height - SIDE)
      .lineTo(side * (w - SIDE), height - SIDE)
      .lineTo(side * (w - SIDE), from);
    out.push(c);
  }
  for (let i = 0; i + 1 < top.length; i++) box(top[i] + halfW, height - SIDE, top[i + 1] - halfW, height);
  return out;
}

const solid = (shape: THREE.Shape | THREE.Shape[], from: number, to: number, curve = 4): THREE.BufferGeometry =>
  new THREE.ExtrudeGeometry(shape, { depth: to - from, bevelEnabled: false, curveSegments: curve }).translate(
    0,
    0,
    from,
  );

function plastic(sensor: Sensor): THREE.BufferGeometry {
  const { columns, rows, window: win, back, front, ear, height, width } = sensor;
  const face = outline(sensor);
  for (const x of columns)
    for (const y of rows)
      face.holes.push(
        new THREE.Path()
          .moveTo(x - win[0], y - win[1])
          .lineTo(x - win[0], y + win[1])
          .lineTo(x + win[0], y + win[1])
          .lineTo(x + win[0], y - win[1])
          .lineTo(x - win[0], y - win[1]),
      );
  const edge = 0.22;
  const plate = new THREE.ExtrudeGeometry(face, {
    depth: PLATE - edge,
    bevelThickness: edge,
    bevelSize: edge,
    bevelOffset: -edge,
    bevelSegments: 2,
    curveSegments: 4,
  }).translate(0, 0, front - PLATE);
  const floor = front - WORKS - 1.6;
  const pieces = [
    plate,
    solid(teeth(sensor), floor, front - PLATE + edge * 0.5),
    solid(outline(sensor, false), back, floor),
  ];
  if (ear) {
    const [w, e, h] = [width / 2, ear.width / 2, ear.height];
    const s = new THREE.Shape();
    s.moveTo(-w, -0.5)
      .lineTo(w, -0.5)
      .lineTo(w, 0.6)
      .lineTo(e + 0.7, h - 1.2)
      .quadraticCurveTo(e, h, e - 1.4, h)
      .lineTo(1.4 - e, h)
      .quadraticCurveTo(-e, h, -e - 0.7, h - 1.2)
      .lineTo(-w, 0.6);
    s.holes.push(new THREE.Path().absellipse(0, h - 2.6, 1.5, 1.5, 0, Math.PI * 2));
    pieces.push(solid(s, back, back + ear.thick, 16).translate(0, height, 0));
  }
  return mergeGeometries(pieces)!.translate(0, BOARD.foot + SENSOR_UP, 0);
}

/** What's behind the windows: its own small green board, the pale square that feels the damp, and a chip. */
const works = once(() => {
  const [canvas, g] = canvas2d(256, 256);
  g.fillStyle = '#34573f';
  g.fillRect(0, 0, 256, 256);
  const part = (color: string, x: number, y: number, w: number, h: number): void => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  part('#284432', 0, 168, 256, 10);
  part('#8f938e', 26, 20, 96, 118);
  part('#6e736f', 38, 32, 72, 94);
  part('#26282b', 150, 88, 74, 70);
  part('#c9a253', 158, 28, 26, 44);
  part('#9a9d9f', 200, 30, 20, 36);
  part('#26282b', 40, 190, 120, 46);
  part('#9a9d9f', 184, 194, 44, 20);
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.7 });
});

/** Where its marks go: on the plain part of its face, under the windows. */
function label({ width, rows, window: win, color, marks }: Sensor): {
  w: number;
  h: number;
  material: () => THREE.Material;
} {
  const [w, h] = [width - 1.6, rows[0] - win[1] - 1.3];
  const px = 40;
  return {
    w,
    h,
    material: once(() => {
      const [canvas, g] = canvas2d(w * px, h * px);
      g.fillStyle = color;
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = '#8b8a86';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = canvasFont('label', 500, 1.95 * px);
      marks.forEach((line, i) => g.fillText(line, canvas.width / 2, canvas.height * ((i + 0.5) / marks.length)));
      return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.55 });
    }),
  };
}

const edges = {
  x0: -BOARD.half,
  x1: BOARD.half,
  z0: -BOARD.tall,
  z1: 0,
  color: 'black',
  pins: [],
  corner: 0.2,
  hole: 3,
  holes: [[0, -HOLE_UP]],
} satisfies BoardSpec;
const legs = [0, 1, 2, 3].map((i) => pinX(i, 4));
const heads = [0, 1, 2].map((i) => pinX(i, 3));
/** The metal round the screw hole, with its ring of little holes. */
const ring = (p: Print): void => {
  rounds(p, '#c9ccd1', 2.55, [0, -HOLE_UP]);
  const small = Array.from({ length: 8 }, (_, i) => (i + 0.5) * (Math.PI / 4));
  rounds(p, '#6b6e73', 0.2, ...small.map((a) => [2.05 * Math.cos(a), 2.05 * Math.sin(a) - HOLE_UP] as const));
};

// Both sides are laid out as they're seen, the foot at z = 0 and up the board towards -z, and stood up after.
const FRONT: BoardSpec = {
  ...edges,
  print(p) {
    tracks(
      p,
      TRACK,
      0.5,
      [
        [heads[0], -2.6],
        [-4.6, -5],
        [-4.6, -9.4],
        [legs[0], -LEGS_UP],
      ],
      [
        [heads[2], -2.6],
        [4.8, -5],
        [4.8, -9.2],
        [legs[3], -LEGS_UP],
      ],
    );
    ring(p);
    rounds(p, '#7d5233', 0.38, [-5.5, -4.6], [5.5, -8.9]);
    p.outline(-5.6, -BOARD.tall + 0.8, 5.6, -9.1);
    p.outline(-4.3, -2.9, 4.3, -0.25);
    ['+', 'out', '−'].forEach((name, i) => p.text(name, heads[i] * 1.12, -3.75, 1.35));
  },
};
const BEHIND: BoardSpec = {
  ...edges,
  print(p) {
    tracks(
      p,
      TRACK,
      0.5,
      [
        [0, -PINS_UP],
        [0, -4],
        [-3.6, -6],
        [-3.6, -14],
        [legs[1], -16.6],
      ],
      [
        [heads[2], -PINS_UP],
        [4.6, -4.4],
        [4.6, -15],
        [2.2, -17],
      ],
    );
    ring(p);
  },
};
const ON_BACK = [
  ...heads.map((x) => joint([x, -PINS_UP], 0.8)),
  ...legs.map((x) => joint([x, -LEGS_UP], 0.7)),
  resistor([-1.9, -16.6], '0805', '103', [3.6, 2]),
  capacitor([2.6, -16.6], '0805', [3.6, 2]),
];

const UPRIGHT = new THREE.Matrix4().makeRotationX(Math.PI / 2);
const STAND = new THREE.Matrix4().makeTranslation(0, BOARD.foot, FACE - PCB_TOP).multiply(UPRIGHT);
const TURNED = new THREE.Matrix4()
  .makeTranslation(0, BOARD.foot, BACK)
  .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
  .multiply(UPRIGHT)
  .multiply(new THREE.Matrix4().makeTranslation(0, -PCB_TOP, 0));

const carrier: Shape[] = [
  ...moved(
    populated(
      FRONT,
      legs.map((x) => joint([x, -LEGS_UP], 0.7)),
    ).filter((s) => ['pcb', 'print', 'smd-metal'].includes(s.name)),
    STAND,
  ),
  ...moved(
    populated(BEHIND, ON_BACK).filter((s) => s.name !== 'pcb'),
    TURNED,
  ).map((s) => ({ ...s, name: `back-${s.name}` })),
  {
    name: 'header',
    material: epoxyMaterial,
    geometry: () => block(3 * PITCH, 2.5, 2.5, 0, BOARD.foot + PINS_UP, FACE + 1.25),
  },
  {
    name: 'pins',
    material: tinMaterial,
    geometry: () => {
      const y = BOARD.foot + PINS_UP;
      return mergeGeometries(
        heads.flatMap((x) => [
          block(0.64, 0.64, 0.32 - FACE, x, y, (FACE + 0.32) / 2),
          block(0.64, y + HOLE_DEPTH, 0.64, x, (y - HOLE_DEPTH) / 2, 0),
        ]),
      )!;
    },
  },
];

function dht(sensor: Sensor): ModuleModel {
  const { width, height, back, front, ear, rows, window: win } = sensor;
  const foot = BOARD.foot + SENSOR_UP;
  const marks = label(sensor);
  // The works fill the inside behind the windows, as far as the sides.
  const inside = {
    x: width / 2 - SIDE - 0.25,
    y0: rows[0] - win[1] - 0.5,
    y1: height - SIDE - 0.25,
  };
  const paper = (w: number, h: number, y: number, z: number): THREE.BufferGeometry =>
    new THREE.PlaneGeometry(w, h).translate(0, y, z);
  return {
    shapes: [
      ...carrier,
      { name: 'plastic', material: plain(sensor.color, 0.55), geometry: () => plastic(sensor) },
      {
        name: 'inside',
        material: plain('#1d211f', 0.8),
        geometry: () =>
          new THREE.BoxGeometry(2 * inside.x, inside.y1 - inside.y0, 1.8).translate(
            0,
            foot + (inside.y0 + inside.y1) / 2,
            front - WORKS - 0.92,
          ),
      },
      {
        name: 'works',
        material: works,
        geometry: () => paper(2 * inside.x, inside.y1 - inside.y0, foot + (inside.y0 + inside.y1) / 2, front - WORKS),
      },
      ...(sensor.marks.length
        ? [
            {
              name: 'marks',
              material: marks.material,
              geometry: () => paper(marks.w, marks.h, foot + 0.55 + marks.h / 2, front + 0.012),
            },
          ]
        : []),
      {
        name: 'legs',
        material: tinMaterial,
        geometry: () => {
          const z = back + 1.9;
          const y = (up: number): number => BOARD.foot + up;
          return mergeGeometries(
            legs.map((x) =>
              tube(
                [
                  [SENSOR_UP + 0.2, z],
                  [SENSOR_UP - 0.5, z],
                  [SENSOR_UP - 1, z - 0.25],
                  [LEGS_UP + 0.15, z - 0.8],
                  [LEGS_UP, FACE + 0.3],
                ].map(([up, at]) => new THREE.Vector3(x, y(up), at)),
                0.26,
                6,
              ),
            ),
          )!;
        },
      },
    ],
    rooms: [
      { x0: -width / 2, x1: width / 2, z0: back, z1: front, top: foot + height, bottom: foot },
      ...(ear
        ? [
            {
              x0: -width / 2,
              x1: width / 2,
              z0: back,
              z1: back + ear.thick,
              top: foot + height + ear.height,
              bottom: foot + height,
            },
          ]
        : []),
      {
        x0: -BOARD.half,
        x1: BOARD.half,
        z0: BACK - 1,
        z1: FACE,
        top: BOARD.foot + BOARD.tall,
        bottom: BOARD.foot,
      },
      { x0: -1.5 * PITCH, x1: 1.5 * PITCH, z0: FACE, z1: 0.4, top: BOARD.foot + 2.6, bottom: BOARD.foot },
    ],
  };
}

export const DHT11: ModuleModel = dht({
  color: '#2fa8dc',
  width: 12,
  height: 15.5,
  back: FACE + 0.4,
  front: FACE + 5.9,
  columns: [-2.1, 0, 2.1],
  rows: [3.1, 5.35, 7.6, 9.9, 12.2],
  window: [0.62, 0.62],
  // Not all of them go round the side, on the real one either.
  sides: [3.1, 7.6, 9.9],
  top: [-2.1, 0, 2.1],
  slot: [1.5, 1.5],
  marks: [],
});

export const DHT22: ModuleModel = dht({
  color: '#f4f3ef',
  width: 15.1,
  height: 20,
  back: FACE + 0.4,
  front: FACE + 8.1,
  columns: [-2.9, 0, 2.9],
  rows: [6.6, 9.1, 11.6, 14.1, 16.6],
  window: [0.7, 0.68],
  sides: [6.6, 9.1, 11.6, 14.1, 16.6],
  top: [-2.9, 0, 2.9],
  slot: [2.6, 1.4],
  ear: { height: 5.1, width: 8.4, thick: 2.2 },
  marks: ['AM2302', 'SN 2312815'],
});
