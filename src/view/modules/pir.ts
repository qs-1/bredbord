// The HC-SR501: a green board lying face up on its pins, a dome of milky plastic over the sensor on top, and
// everything else hanging underneath, with the two orange knobs at the edge towards you.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { epoxyMaterial, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, moulded, roundedBox } from '../solids';
import { canvas2d, toTexture } from '../textures';
import { once, PCB, pinX, plain, SPACER, type BoardSpec, type Live, type ModuleModel, type Room } from './kit';
import { joint, moved, populated, rounds, tracks } from './smd';

/**
 * The board's edges, and how high its underside is: it stands on its pins, with room for a wire lying over another to
 * go under what hangs from it.
 */
const [HALF, Z0, Z1] = [16.1, -1.9, 22.4];
const UNDER = 9;
const TOP = UNDER + PCB;
const MIDDLE = (Z0 + Z1) / 2;
/** The square foot of the dome, and the dome. */
const FOOT = { size: 23.4, height: 3.4 };
const DOME = 11.35;
const HOLES = [-14, 14].map((x) => [x, MIDDLE] as const);
const COPPER = '#258048';

/** What hangs from it: where each is, seen from above. */
const CANS = [
  [-13.4, 0.3],
  [12.9, 0.1],
  [-13.8, 20.1],
  [9.2, 19.7],
] as const;
const CAN = { radius: 2.05, length: 6.1 };
const POTS = { delay: -6.8, range: 1.9 };
const POT = { width: 6.6, high: 6.5, z0: 17.8, z1: 21.9 };
const JUMPER = { x: 13.6, z: 18.1, pin: 7, cap: 5.1 };

const SPEC: BoardSpec = {
  x0: -HALF,
  x1: HALF,
  z0: Z0,
  z1: Z1,
  color: 'green',
  pins: [],
  names: 'none',
  corner: 0.3,
  hole: 2.1,
  holes: HOLES,
  print(p) {
    tracks(
      p,
      COPPER,
      0.45,
      [
        [-14.3, 1.6],
        [-14.8, 4],
        [-12, 6.4],
        [-9, 6.4],
      ],
      [
        [-14.3, 19],
        [-14.3, 15.6],
        [-11.4, 13.4],
      ],
      [
        [13.5, 15.7],
        [15, 14],
        [15, 3],
        [14.1, 1],
      ],
      [
        [13.5, 18.3],
        [11.8, 16.6],
        [11.8, 8],
      ],
    );
    p.outline(-HALF + 0.55, Z0 + 0.55, HALF - 0.55, Z1 - 0.55, 0.9);
    rounds(p, '#1d6b3c', 1.75, ...HOLES);
  },
};

const JOINTS = (
  [
    [-14.3, 1.2],
    [-14.3, -0.6],
    [-14.3, 21],
    [-14.3, 19.2],
    [12.1, -0.2],
    [14.2, -0.2],
    [13.6, 20.7],
    [13.6, 18.1],
    [13.6, 15.5],
  ] as const
).map((at) => joint(at, 0.7));

/** Each lens of the dome by its middle: how far over from the top, and which way round, radians. */
const LENSES: readonly [number, number][] = [
  [0, 0],
  ...[
    [6, 0.41, 0],
    [11, 0.79, 0.2],
    [13, 1.17, 0],
  ].flatMap(([n, over, from]) =>
    Array.from({ length: n }, (_, i): [number, number] => [over, from + (i / n) * Math.PI * 2]),
  ),
];
/** How far over the lenses go, radians. From there down the dome is a plain band. */
const BAND = 1.33;

/**
 * The dome's lenses, looked at from above with the rim pulled out to where it can be seen. They're on the inside, and
 * seen through it: each is a soft hollow, paler round its edge and bluish on its lower side. `tall` is how far each
 * place stands out, and `shade` how it's coloured.
 */
const lenses = once(() => {
  const size = 512;
  const [tall, shade] = [canvas2d(size, size), canvas2d(size, size)];
  const [bumps, colors] = [tall[1].createImageData(size, size), shade[1].createImageData(size, size)];
  const middles = LENSES.map(([over, round]) =>
    new THREE.Vector3(0, 1, 0)
      .applyAxisAngle(new THREE.Vector3(1, 0, 0), over)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), round),
  );
  const at = new THREE.Vector3();
  const { smoothstep } = THREE.MathUtils;
  for (let i = 0; i < size * size; i++) {
    const [u, v] = [((i % size) + 0.5) / size - 0.5, (Math.floor(i / size) + 0.5) / size - 0.5];
    const over = Math.min(1.7, (Math.hypot(u, v) * Math.PI) / 0.98);
    const round = Math.atan2(u, v);
    at.set(Math.sin(over) * Math.sin(round), Math.cos(over), Math.sin(over) * Math.cos(round));
    let [first, second, which] = [-1, -1, 0];
    middles.forEach((m, k) => {
      const near = m.dot(at);
      if (near > first) [second, first, which] = [first, near, k];
      else if (near > second) second = near;
    });
    // How far it is from the seam between two of them, and from where they end.
    const seam = Math.min(Math.acos(Math.min(1, second)) - Math.acos(Math.min(1, first)), 1.6 * Math.abs(BAND - over));
    const inside = over < BAND ? smoothstep(seam, 0, 0.22) : 0;
    const low = which ? smoothstep(over - LENSES[which][0], -0.2, 0.24) : 0.4;
    const dim = over < BAND ? inside * (0.25 + 0.75 * low) + 0.14 * low : 0.1;
    colors.data.set([249 - 54 * dim, 251 - 38 * dim, 252 - 31 * dim, 255], i * 4);
    bumps.data.fill(255 * (1 - (1 - inside) ** 2), i * 4, i * 4 + 3);
    bumps.data[i * 4 + 3] = 255;
  }
  tall[1].putImageData(bumps, 0, 0);
  shade[1].putImageData(colors, 0, 0);
  const bumpMap = new THREE.CanvasTexture(tall[0]);
  return new THREE.MeshStandardMaterial({ map: toTexture(shade[0]), bumpMap, bumpScale: 0.7, roughness: 0.22 });
});

function dome(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(DOME, 48, 18, 0, Math.PI * 2, 0, Math.PI / 2);
  const [at, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const over = Math.acos(Math.min(1, y / DOME)) / Math.PI;
    const far = Math.hypot(x, z) || 1;
    uv.setXY(i, 0.5 + (x / far) * over * 0.98, 0.5 - (z / far) * over * 0.98);
  }
  return g.translate(0, TOP + FOOT.height, MIDDLE);
}

const hanging = (g: THREE.BufferGeometry, x: number, z: number): THREE.BufferGeometry => g.translate(x, UNDER, z);

/** The end of a knob's turn is this far from its middle, radians. */
const TURN = (135 * Math.PI) / 180;
const KNOB = { radius: 2.45, thick: 0.9 };

/** What's set on its card, seen on it: the knobs turn, and the yellow cap goes to the other two pins. */
function settings(): Live {
  const disc = new THREE.CylinderGeometry(KNOB.radius, KNOB.radius, KNOB.thick, 28).rotateX(Math.PI / 2);
  const slots = mergeGeometries([block(2.7, 0.7, 0.1), block(0.7, 2.7, 0.1), block(0.6, 0.45, 0.1, 0, 1.95, 0)])!;
  const cover = block(2.4, JUMPER.cap, 4.95, JUMPER.x, UNDER - JUMPER.pin + JUMPER.cap / 2, 0, 0.3);
  const orange = plain('#ee7a1c', 0.45);
  const knobs = (['delay', 'range'] as const).map((key) => {
    const knob = new THREE.Group().add(new THREE.Mesh(disc, orange));
    const slot = new THREE.Mesh(slots, plain('#5a2c0c', 0.7));
    slot.position.z = KNOB.thick / 2 + 0.01;
    knob.add(slot);
    knob.position.set(POTS[key], UNDER - POT.high / 2 - 0.1, POT.z1 + KNOB.thick / 2 - 0.1);
    return knob;
  });
  const cap = new THREE.Mesh(cover, plain('#e9b41c', 0.45));
  const object = new THREE.Group().add(...knobs, cap);
  const shown = [NaN, NaN, NaN];
  return {
    object,
    update({ around }) {
      const now = [
        ((around.delay ?? 3) - 3) / 297,
        ((around.range ?? 5) - 3) / 4,
        JUMPER.z + ((around.repeats ?? 1) ? -PITCH / 2 : PITCH / 2),
      ];
      if (now.every((v, i) => v === shown[i])) return false;
      now.forEach((v, i) => (shown[i] = v));
      knobs.forEach((knob, i) => (knob.rotation.z = TURN - 2 * TURN * now[i]));
      cap.position.z = now[2];
      return true;
    },
    dispose() {
      disc.dispose();
      slots.dispose();
      cover.dispose();
    },
  };
}

const canRoom = ([x, z]: readonly [number, number]): Room => ({
  x0: x - CAN.radius,
  x1: x + CAN.radius,
  z0: z - CAN.radius,
  z1: z + CAN.radius,
  top: UNDER,
  bottom: UNDER - CAN.length,
});

export const PIR: ModuleModel = {
  shapes: [
    ...moved(populated(SPEC, JOINTS), new THREE.Matrix4().makeTranslation(0, UNDER - SPACER, 0)),
    {
      name: 'foot',
      material: plain('#e4eaeb', 0.24),
      geometry: () =>
        moulded(roundedBox(FOOT.size, FOOT.size, 1.1, 4), [
          [0, 0],
          [FOOT.height - 0.5, 0.12],
          [FOOT.height - 0.14, 0.26],
          [FOOT.height, 0.6],
        ]).translate(0, TOP, MIDDLE),
    },
    { name: 'dome', material: lenses, geometry: dome },
    {
      name: 'cans',
      material: plain('#1f2024', 0.4),
      geometry: () =>
        mergeGeometries(
          CANS.map(([x, z]) =>
            hanging(
              new THREE.CylinderGeometry(CAN.radius, CAN.radius - 0.15, CAN.length, 20).translate(
                0,
                -CAN.length / 2,
                0,
              ),
              x,
              z,
            ),
          ),
        )!,
    },
    {
      name: 'stripes',
      material: plain('#b9bcc0', 0.5),
      geometry: () =>
        mergeGeometries(
          CANS.map(([x, z], i) =>
            hanging(
              new THREE.CylinderGeometry(
                CAN.radius + 0.03,
                CAN.radius - 0.12,
                CAN.length - 0.7,
                5,
                1,
                true,
                [2, 1, 5.9, 0.5][i],
                0.75,
              ).translate(0, -CAN.length / 2, 0),
              x,
              z,
            ),
          ),
        )!,
    },
    {
      name: 'pots',
      material: plain('#d9d7cf', 0.45),
      geometry: () =>
        mergeGeometries(
          Object.values(POTS).map((x) =>
            hanging(block(POT.width, POT.high, POT.z1 - POT.z0, 0, -POT.high / 2, (POT.z0 + POT.z1) / 2, 0.25), x, 0),
          ),
        )!,
    },
    {
      name: 'black',
      material: epoxyMaterial,
      geometry: () =>
        mergeGeometries([
          block(3 * PITCH, 2.5, 2.5, 0, UNDER - 1.25, 0),
          block(2.5, 2.5, 3 * PITCH, JUMPER.x, UNDER - 1.25, JUMPER.z),
          // The chip that does the watching, and its regulator.
          block(3.9, 1.6, 9.9, 9, UNDER - 0.9, 8.6),
          block(4.5, 1.5, 2.5, -9.6, UNDER - 0.85, 6.4),
        ])!,
    },
    {
      name: 'pins',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries([
          ...[0, 1, 2].map((i) => block(0.64, UNDER + HOLE_DEPTH, 0.64, pinX(i, 3), (UNDER - HOLE_DEPTH) / 2, 0)),
          ...[-1, 0, 1].map((k) =>
            block(0.64, JUMPER.pin, 0.64, JUMPER.x, UNDER - JUMPER.pin / 2 - 0.05, JUMPER.z + k * PITCH),
          ),
          ...[-1, 1].flatMap((side) =>
            Array.from({ length: 8 }, (_, i) => block(1, 0.3, 0.42, 9 + side * 2.6, UNDER - 0.15, 4.2 + i * 1.27)),
          ),
        ])!,
    },
  ],
  rooms: [
    { x0: -HALF, x1: HALF, z0: Z0, z1: Z1, top: TOP + 0.9, bottom: UNDER },
    {
      x0: -FOOT.size / 2,
      x1: FOOT.size / 2,
      z0: MIDDLE - FOOT.size / 2,
      z1: MIDDLE + FOOT.size / 2,
      top: TOP + FOOT.height + DOME,
      bottom: TOP,
    },
    ...CANS.map(canRoom),
    {
      x0: POTS.delay - POT.width / 2,
      x1: POTS.range + POT.width / 2,
      z0: POT.z0,
      z1: POT.z1 + KNOB.thick,
      top: UNDER,
      bottom: UNDER - POT.high,
    },
    {
      x0: JUMPER.x - 1.25,
      x1: JUMPER.x + 1.25,
      z0: JUMPER.z - 3.8,
      z1: JUMPER.z + 3.8,
      top: UNDER,
      bottom: UNDER - JUMPER.pin,
    },
    { x0: -1.5 * PITCH, x1: 1.5 * PITCH, z0: -1.25, z1: 1.25, top: UNDER, bottom: UNDER - 2.5 },
  ],
  solid: true,
  live: settings,
};
