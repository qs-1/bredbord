// The HC-SR04: a blue board standing on its bent pins, with two aluminium cans on the front of it, one that clicks
// and one that listens, and the chips that work them on its back.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { epoxyMaterial, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, moulded, roundedBox, turned } from '../solids';
import { canvas2d, toTexture } from '../textures';
import { once, PCB, PCB_COLORS, PCB_TOP, pinX, plain, type BoardSpec, type ModuleModel, type Print } from './kit';
import { capacitor, chip, joint, moved, populated, resistor, rounds, row, TRACK, tracks, type Smd } from './smd';

const PINS = ['Vcc', 'Trig', 'Echo', 'Gnd'];
/**
 * How far the plastic of its pins is off the breadboard. They're longer than a breadboard is deep, and it's high enough
 * for one wire lying over another to go under it.
 */
const GAP = 2;
/** Its edges, x from the middle and y up from its foot, and where its foot and its two faces are. */
const BOARD = { half: 22.65, top: 20.3, foot: GAP + 1.2 };
const FACE = 3.9;
const BACK = FACE - PCB;
/** How far up the board its pins go through it. */
const SOLDERED = 1.6;
const HOLES = [-1, 1].flatMap((side) => [1.4, 18.8].map((up) => [side * 21.2, -up] as const));

/** The cans: where they are on the board, and their size. */
const CAN = { x: 13, up: 10.3, radius: 8.05, deep: 12.2, open: 6.35 };
const CRYSTAL = { up: 17.5, length: 11, width: 4.7, deep: 3.5 };

const edges: Pick<BoardSpec, 'x0' | 'x1' | 'z0' | 'z1' | 'color' | 'pins' | 'names' | 'corner' | 'hole' | 'holes'> = {
  x0: -BOARD.half,
  x1: BOARD.half,
  z0: -BOARD.top,
  z1: 0,
  color: 'cobalt',
  pins: PINS,
  names: 'none',
  corner: 0.2,
  hole: 2,
  holes: HOLES,
};
/** The holes at its corners have no metal round them, and its pins' have a ring. */
const rings = (p: Print, side: number): void => {
  rounds(p, PCB_COLORS.cobalt, 1.75, ...HOLES);
  rounds(p, '#c9ccd1', 1, ...PINS.map((_, i) => [side * pinX(i, 4), -SOLDERED] as const));
};

// Both sides are laid out as they're seen, the foot at z = 0 and up the board towards -z, and stood up when it's all
// there.
const FRONT: BoardSpec = {
  ...edges,
  print(p) {
    const x = (i: number): number => pinX(i, 4);
    tracks(
      p,
      TRACK,
      0.34,
      [
        [x(0), -SOLDERED],
        [x(0), -7],
        [-5, -8.6],
        [-5, -12],
        [-3.2, -14.2],
      ],
      [
        [x(1), -SOLDERED],
        [x(1), -11.5],
        [-0.6, -12.4],
        [-0.6, -15],
      ],
      [
        [x(2), -SOLDERED],
        [x(2), -10],
        [3.4, -12.2],
        [4.8, -12.2],
      ],
      [
        [x(3), -SOLDERED],
        [x(3), -5.4],
        [4.9, -6.8],
        [4.9, -9.6],
      ],
      [
        [6.4, -1.6],
        [9.4, -1.6],
        [11, -0.9],
        [16, -0.9],
      ],
      [
        [-6, -19],
        [-10, -19.4],
        [-16.4, -19.4],
      ],
      [
        [6, -19],
        [9.4, -19.4],
        [17, -19.4],
      ],
    );
    rings(p, 1);
    PINS.forEach((name, i) => p.text(name, x(i), -4.9, 1.6, -Math.PI / 2));
    // Low enough to be read past the crystal from above.
    p.text('HC-SR04', 0, -10.4, 2);
    p.text('T', -18.6, -1.9, 2.1);
    p.text('R', 18.6, -1.9, 2.1);
  },
};

/** One of the little parts down the back, by where it is as seen from behind. */
const tiny = (x: number, up: number, mark: string, turn = 0): Smd => {
  const box = [3.1, 1.7] as const;
  return mark ? resistor([x, -up, turn], '0603', mark, box) : capacitor([x, -up, turn], '0603', box);
};
const so = (x: number, legs: number, turn: number, mark: string): Smd =>
  chip([x, -10.3, turn], {
    length: legs * 1.27 - 0.2,
    width: 3.9,
    height: 1.6,
    span: 6,
    pitch: 1.27,
    legs: [row(legs), row(legs)],
    marks: mark ? [mark] : [],
    mark: 0.95,
    dot: true,
  });
const BEHIND: BoardSpec = {
  ...edges,
  print(p) {
    tracks(
      p,
      TRACK,
      0.34,
      ...[-1, 1].flatMap((side): [number, number][][] => [
        [
          [side * 7.7, -17.8],
          [side * 5.4, -18.6],
          [side * 2.4, -18.6],
        ],
        [
          [side * 9.4, -14.5],
          [side * 10.4, -13.4],
          [side * 10.4, -7],
          [side * 9.4, -6],
        ],
        [
          [side * 13, -15.2],
          [side * 14.6, -13.4],
          [side * 14.6, -8],
          [side * 13, -5.3],
        ],
      ]),
      [
        [-3.8, -SOLDERED],
        [-5.6, -3.4],
        [-5.6, -13],
      ],
      [
        [1.27, -SOLDERED],
        [1.27, -5],
        [4.6, -6.8],
        [6.2, -6.8],
      ],
    );
    rings(p, -1);
    PINS.forEach((name, i) => p.text(name, -pinX(i, 4), -4.5, 1.2, -Math.PI / 2));
    p.outline(-5.4, -2.9, 5.4, -0.3, 0.18);
    p.text('HC-SR04', 14.8, -1.6, 1.2);
  },
};
const UPS = [16.7, 14.5, 12.4, 10.3, 8.1, 6, 3.9];
const ON_BACK: Smd[] = [
  so(-18, 7, 2, 'LM324'),
  so(0, 7, 0, ''),
  so(19, 8, 1, ''),
  ...UPS.map((up, i) => tiny(-7.7, up, ['103', '', '', '', '562', '103', '202'][i])),
  ...UPS.slice(1).map((up, i) => tiny(7.7, up, ['330', '', '562', '124', '103', '103'][i])),
  tiny(-17, 18.8, '103'),
  tiny(-13.3, 18.8, '472'),
  tiny(-9.7, 18.8, '124'),
  tiny(-20.7, 15.2, '153'),
  tiny(-17.2, 15.7, '', 1),
  tiny(-20.7, 5.2, '753'),
  tiny(-17.2, 4.6, '', 1),
  tiny(-14.2, 1.7, ''),
  tiny(-9.7, 1.7, '822'),
  tiny(18, 16.8, '392'),
  tiny(18, 3.9, '103'),
  ...[-1, 1].flatMap((side) => [
    joint([side * 13, -15.2], 0.9),
    joint([side * 13, -5.3], 0.9),
    joint([side * 2.45, -17.6], 0.65),
  ]),
];

const UPRIGHT = new THREE.Matrix4().makeRotationX(Math.PI / 2);
/** Stands the front up, its foot over the breadboard; and the back, turned to face the other way. */
const STAND = new THREE.Matrix4().makeTranslation(0, BOARD.foot, FACE - PCB_TOP).multiply(UPRIGHT);
const TURNED = new THREE.Matrix4()
  .makeTranslation(0, BOARD.foot, BACK)
  .multiply(new THREE.Matrix4().makeRotationY(Math.PI))
  .multiply(UPRIGHT)
  .multiply(new THREE.Matrix4().makeTranslation(0, -PCB_TOP, 0));

/** Something that stands out from the front of the board, `x` along it and `up` from its foot. */
const out = (g: THREE.BufferGeometry, x: number, up: number): THREE.BufferGeometry =>
  g.rotateX(Math.PI / 2).translate(x, BOARD.foot + up, FACE);

const can = (): THREE.BufferGeometry =>
  turned(
    [
      [CAN.radius - 0.3, 0],
      [CAN.radius - 0.3, CAN.deep - 1.9],
      [CAN.radius, CAN.deep - 1.5],
      [CAN.radius, CAN.deep - 0.6],
      [CAN.radius - 0.2, CAN.deep - 0.2],
      [CAN.radius - 0.6, CAN.deep],
      [CAN.open + 0.35, CAN.deep],
      [CAN.open + 0.06, CAN.deep - 0.15],
      [CAN.open, CAN.deep - 0.4],
      [CAN.open, CAN.deep - 1.1],
    ],
    56,
  );

/** What's seen in the mouth of a can: a black gauze, and the bright cone that moves the air, through it. */
const gauze = once(() => {
  const size = 512;
  const mm = size / (2 * CAN.open);
  const [canvas, g] = canvas2d(size, size);
  g.fillStyle = '#1b1c1e';
  g.fillRect(0, 0, size, size);
  const ring = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, 5 * mm);
  ring.addColorStop(0, '#55575a');
  ring.addColorStop(0.85, '#3a3b3e');
  ring.addColorStop(1, '#232427');
  g.fillStyle = ring;
  g.beginPath();
  g.arc(size / 2, size / 2, 5 * mm, 0, Math.PI * 2);
  g.fill();
  const cone = g.createRadialGradient(size * 0.47, size * 0.45, 0.2 * mm, size / 2, size / 2, 3.6 * mm);
  cone.addColorStop(0, '#77797c');
  cone.addColorStop(0.12, '#eceded');
  cone.addColorStop(0.55, '#c3c5c7');
  cone.addColorStop(1, '#7e8184');
  g.fillStyle = cone;
  g.beginPath();
  g.arc(size / 2, size / 2, 3.6 * mm, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(17, 18, 20, 0.88)';
  const step = 0.46 * mm;
  for (let at = 0; at < size; at += step) {
    g.fillRect(at, 0, 0.19 * mm, size);
    g.fillRect(0, at, size, 0.19 * mm);
  }
  return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.55, metalness: 0.15 });
});

/** Its pins: through the board, back, and down into the breadboard. */
const pins = (): THREE.BufferGeometry =>
  mergeGeometries(
    PINS.flatMap((_, i) => {
      const [x, y] = [pinX(i, 4), BOARD.foot + SOLDERED];
      return [
        block(0.64, y + 0.32 + HOLE_DEPTH, 0.64, x, (y + 0.32 - HOLE_DEPTH) / 2, 0),
        block(0.64, 0.64, FACE + 0.9, x, y, (FACE + 0.9) / 2),
        out(
          turned(
            [
              [0.95, 0],
              [0.62, 0.3],
              [0.42, 0.85],
              [0.001, 1],
            ],
            12,
          ),
          x,
          SOLDERED,
        ),
      ];
    }),
  )!;

const both = [-1, 1];

export const HCSR04: ModuleModel = {
  shapes: [
    ...moved(
      populated(FRONT, []).filter((s) => s.name === 'pcb' || s.name === 'print'),
      STAND,
    ),
    ...moved(
      populated(BEHIND, ON_BACK).filter((s) => !['pcb', 'header', 'pins'].includes(s.name)),
      TURNED,
    ).map((s) => ({ ...s, name: `back-${s.name}` })),
    {
      name: 'cans',
      material: plain('#c6c9cc', 0.34, 0.88),
      geometry: () => mergeGeometries(both.map((side) => out(can(), side * CAN.x, CAN.up)))!,
    },
    {
      name: 'gauze',
      material: gauze,
      geometry: () =>
        mergeGeometries(
          both.map((side) =>
            new THREE.CircleGeometry(CAN.open + 0.05, 48).translate(
              side * CAN.x,
              BOARD.foot + CAN.up,
              FACE + CAN.deep - 0.8,
            ),
          ),
        )!,
    },
    {
      name: 'crystal',
      material: plain('#cfcdc6', 0.26, 0.85),
      geometry: () => {
        const { length, width, deep, up } = CRYSTAL;
        return out(
          moulded(
            roundedBox(length, width, width / 2, 7),
            [
              [0, 0],
              [0.42, 0],
              [0.5, 0.36],
              [deep - 0.3, 0.36],
              [deep - 0.08, 0.46],
              [deep, 0.7],
            ],
            0.5,
          ),
          0,
          up,
        );
      },
    },
    { name: 'header', material: epoxyMaterial, geometry: () => block(4 * PITCH, 2.5, 2.5, 0, GAP + 1.25, 0) },
    { name: 'pins', material: tinMaterial, geometry: pins },
  ],
  rooms: [
    { x0: -BOARD.half, x1: BOARD.half, z0: BACK, z1: FACE, top: BOARD.foot + BOARD.top, bottom: BOARD.foot },
    { x0: -21.8, x1: 22.2, z0: BACK - 1.7, z1: BACK, top: BOARD.foot + 19.8, bottom: BOARD.foot + 1 },
    ...both.map((side) => ({
      x0: side * CAN.x - CAN.radius,
      x1: side * CAN.x + CAN.radius,
      z0: FACE,
      z1: FACE + CAN.deep,
      top: BOARD.foot + CAN.up + CAN.radius,
      bottom: BOARD.foot + CAN.up - CAN.radius,
    })),
    { x0: -5.5, x1: 5.5, z0: FACE, z1: FACE + CRYSTAL.deep, top: BOARD.foot + 19.9, bottom: BOARD.foot + 15.1 },
    { x0: -2 * PITCH, x1: 2 * PITCH, z0: -1.25, z1: 1.25, top: BOARD.foot + SOLDERED + 0.4, bottom: GAP },
    // Its pins going through the board, over the row of holes that takes up.
    { x0: -2 * PITCH, x1: 2 * PITCH, z0: 1.25, z1: FACE + 1, top: BOARD.foot + 2.6, bottom: BOARD.foot },
  ],
};
