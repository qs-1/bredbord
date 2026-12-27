// Batteries on the desk beside the board, each on a red and a black lead: a 9 V one with a clip on its snaps, AA cells
// in an open tray with springs, and a coin cell in a flat holder.
//
// They lie along the board's edge, their leads at the left end. Behind the board they're turned half round, so that
// what's printed on them still reads the right way up, and the leads are at the right.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import { tube } from '../geometry';
import { grounded } from '../grounding';
import { tinMaterial, WIRE_HEX } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, moulded, roundedBox, turned } from '../solids';
import { canvas2d, toTexture } from '../textures';
import {
  leadPath,
  once,
  pinX,
  plain,
  turnedRooms,
  turnedShapes,
  wires,
  type At,
  type Lie,
  type ModuleModel,
  type Room,
  type Shape,
} from './kit';

/** From the board's edge to the battery, which its leads run along in. */
const GAP = 10.5;
const CREAM = '#e9e5da';
const RED = '#c9432e';
const INK = '#26282b';

const BLACK = plain(0x1f2022, 0.62, 0, 'foot');
const TIN = plain(0xcfd2d7, 0.27, 1, 'foot');
const VINYL = plain(0x17181a, 0.5, 0, 'foot');
const STEEL = plain(0xc3c7cc, 0.3, 0.95, 'foot');
const WRAP = plain(CREAM, 0.42, 0, 'foot');
const BAND = plain(RED, 0.42, 0, 'foot');

/** What's round is made standing up; this lays it down with its top to the right. */
const lay = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateZ(-Math.PI / 2);
/** The same for what has no picture on it. */
const bare = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
};

/** A picture of a label, `w` × `h` mm: `draw` works in mm. */
function label(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Material {
  const px = 20;
  const [canvas, g] = canvas2d(w * px, h * px);
  g.scale(px, px);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  draw(g);
  return grounded(new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.42 }), 'foot');
}
/** Words `size` mm tall with their middle at x, y. */
function words(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color = INK): void {
  g.fillStyle = color;
  // Fonts come out ragged at a pixel or two high: drawn big, and scaled down with the rest.
  g.save();
  g.translate(x, y);
  g.scale(0.05, 0.05);
  g.font = canvasFont('label', 700, size * 1.35 * 20);
  g.fillText(text, 0, 0);
  g.restore();
}

// ---- its leads ----

/** Wires' insulation, half its thickness. */
const WIRE = 0.65;

/**
 * The two leads, from their holes to the end of it that's to the `side` (−1 the left), where `last` says the way they
 * go into it: the first of them, and the second. The one nearer that side, or on a rail the one further back, is the
 * first to turn that way, so they never cross.
 */
function leads(lie: Lie, side: number, last: (lane: number) => readonly At[]): Shape[] {
  const { crossed, rail } = lie;
  // Where + and − are, the pins side by side or, on a rail, one behind the other.
  const at = [0, 1].map((i): [number, number] =>
    rail ? [0, pinX(crossed ? 1 - i : i, 2)] : [pinX(crossed ? 1 - i : i, 2), 0],
  );
  return [
    wires('leads-wires', () =>
      at.map(([x, z], i) => {
        const lane = (rail ? z < 0 : x * side > 0) ? 0 : 1;
        const by: At[] = [
          [side * (lane ? 4 : 7.5), WIRE + 0.15, lane ? 5.4 : 3.4],
          ...last(lane).map(([px, py, pz]): At => [side * px, py, pz]),
        ];
        const start = new THREE.Vector3(x, 1.3, z);
        return {
          color: i ? WIRE_HEX.black : WIRE_HEX.red,
          radius: WIRE,
          path:
            rail && !lane
              ? // Up beside the one in front of it, and over.
                [start, ...leadPath(lie, [side * 1.5, 4.4, z + 0.3], by)]
              : leadPath(lie, [x, 1.3, z], by),
        };
      }),
    ),
    {
      name: 'leads-ends',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          at.map(([x, z]) =>
            new THREE.CylinderGeometry(0.36, 0.36, HOLE_DEPTH + 1.5, 8).translate(x, (1.5 - HOLE_DEPTH) / 2, z),
          ),
        )!,
    },
  ];
}
/** The ends of them, whichever way they're put in. */
const LEAD_ROOMS: readonly Room[] = [
  { x0: -PITCH / 2 - 0.65, x1: PITCH / 2 + 0.65, z0: -0.7, z1: 0.7, top: 4 },
  { x0: -0.7, x1: 0.7, z0: -PITCH / 2 - 0.65, z1: PITCH / 2 + 0.65, top: 4 },
];

/** One that's `deep` from front to back, and the same turned round for behind the board. */
function battery(
  shapes: readonly Shape[],
  room: Omit<Room, 'z0' | 'z1'>,
  deep: number,
  last: (lane: number) => readonly At[],
): ModuleModel {
  const rooms: Room[] = [{ ...room, z0: GAP, z1: GAP + deep }];
  const turn = 2 * GAP + deep;
  const lead = (side: number): ModuleModel['lead'] => ({
    rooms: LEAD_ROOMS,
    shapes: (lie) => leads(lie, side, last),
  });
  return {
    ...{ shapes, rooms, lead: lead(-1) },
    far: { shapes: turnedShapes(shapes, turn), rooms: turnedRooms(rooms, turn), lead: lead(1) },
  };
}

// ---- 9 V ----

/** A PP3 lying on its broad side: its can from end to end, and the clip on its snaps. */
const PP3 = { x0: -21.4, x1: 24.6, deep: 26.5, high: 17.5, corner: 2.4 };
/** Its middle, a hair off the desk for the band round it. */
const [PP3_Y, PP3_Z] = [PP3.high / 2 + 0.03, GAP + PP3.deep / 2];
const CLIP = { x0: -29.2, x1: -24.2, deep: 25.6, high: 12.4 };

/** Something of the can's shape from `x0` to `x1`, `inset` smaller all round, its ends' edges rounded by `soft`. */
const can = (x0: number, x1: number, inset = 0, soft = 0.7): THREE.BufferGeometry =>
  lay(
    moulded(
      (more) =>
        // Laid down, what was across is up.
        roundedBox(PP3.high - 2 * inset, PP3.deep - 2 * inset, PP3.corner - inset, 5)(more),
      [
        [x0, soft],
        [x0 + soft * 0.35, soft * 0.35],
        [x0 + soft, 0],
        [x1 - soft, 0],
        [x1 - soft * 0.35, soft * 0.35],
        [x1, soft],
      ],
    ),
  ).translate(0, PP3_Y, PP3_Z);

const nineLabel = once(() =>
  label(34, 21, (g) => {
    g.fillStyle = CREAM;
    g.fillRect(0, 0, 34, 21);
    words(g, '9 V', 12.2, 7.4, 8.2);
    words(g, 'BREDBORD', 12.4, 15.6, 3.2);
    words(g, 'ALKALINE', 28.4, 5, 1.35);
    words(g, '6LR61', 28.4, 8.4, 1.35);
    // Which snap is which, as it's printed on them.
    words(g, '+', 28.4, 14, 4, RED);
    words(g, '−', 28.4, 18, 4);
  }),
);

export const BATTERY_9V: ModuleModel = battery(
  [
    { name: 'can', material: WRAP, geometry: () => can(PP3.x0, PP3.x1) },
    { name: 'band', material: BAND, geometry: () => can(PP3.x0 + 1.6, PP3.x0 + 8.4, -0.03, 0.02) },
    {
      name: 'label',
      material: nineLabel,
      geometry: () =>
        new THREE.PlaneGeometry(34, 21).rotateX(-Math.PI / 2).translate(PP3.x0 + 8.4 + 17.2, PP3.high + 0.06, PP3_Z),
    },
    {
      name: 'steel',
      material: STEEL,
      geometry: () =>
        mergeGeometries([
          can(PP3.x1 - 0.5, PP3.x1 + 0.35, 1.1, 0.25),
          can(PP3.x0 - 0.35, PP3.x0 + 0.5, 0.9, 0.25),
          // Its two snaps, in the clip's.
          ...[-6.35, 6.35].map((z) =>
            bare(new THREE.CylinderGeometry(3.1, 3.4, 3.4, 20).rotateZ(Math.PI / 2)).translate(
              PP3.x0 - 1.8,
              PP3_Y,
              PP3_Z + z,
            ),
          ),
        ])!,
    },
    {
      name: 'clip',
      material: VINYL,
      geometry: () =>
        mergeGeometries([
          lay(
            moulded(roundedBox(CLIP.high, CLIP.deep, CLIP.high / 2 - 0.1, 8), [
              [CLIP.x0, 1.3],
              [CLIP.x0 + 0.4, 0.55],
              [CLIP.x0 + 1.2, 0.05],
              [CLIP.x1 - 0.8, 0],
              [CLIP.x1 - 0.2, 0.25],
              [CLIP.x1, 0.8],
            ]),
          ).translate(0, PP3_Y, PP3_Z),
          // The sleeve its leads come out of.
          bare(block(3, 4.4, 3.4, (CLIP.x0 + CLIP.x1) / 2, PP3_Y, GAP + 1.3, 0.7)),
        ])!,
    },
  ],
  { x0: CLIP.x0 - 0.6, x1: PP3.x1 + 0.4, top: PP3.high + 0.1 },
  PP3.deep,
  (lane) => {
    const x = -(CLIP.x0 + CLIP.x1) / 2 + (lane ? -0.72 : 0.72);
    return [
      [18.5 + (lane ? -0.6 : 0.6), 0.8, lane ? 5.2 : 3.6],
      [x - 1.4, 3, lane ? 6.6 : 5.2],
      [x, 7, 8.4],
      [x, PP3_Y, GAP + 0.4],
    ];
  },
);

// ---- AA cells in a tray ----

const AA = { radius: 7.1, long: 49.2, nub: 1.3 };
/** The tray: half its length to its end walls' outsides, how thick those are, its walls' height, and room for a cell. */
const TRAY = { half: 29.4, end: 1.9, floor: 1.4, high: 14.8, low: 7.4, each: 15.3, side: 1.5 };
const CELL_Y = TRAY.floor + AA.radius + 0.1;
/** Where a cell's + end comes, against the plate there; a spring fills what's left at the other end. */
const PLUS_X = TRAY.half - TRAY.end - 0.6;

const aaLabel = once(() => {
  const [round, long] = [2 * Math.PI * AA.radius, AA.long - 1.2];
  return label(round, long, (g) => {
    g.fillStyle = CREAM;
    g.fillRect(0, 0, round, long);
    g.fillStyle = RED;
    g.fillRect(0, 0, round, 11.5);
    // The same twice, so that some of it's up whichever way it lies.
    for (const at of [0.75, 0.25]) {
      g.save();
      g.translate(at * round, 0);
      g.rotate(-Math.PI / 2);
      words(g, 'BREDBORD', -26.5, -1.1, 3.6);
      words(g, 'AA  1.5 V  ALKALINE', -26.5, 3.4, 1.5);
      words(g, '+', -6, 0, 6, CREAM);
      words(g, '−', -long + 3.2, 0, 4.6);
      g.restore();
    }
  });
});

/** The outline of a wall along the cells, higher at its ends, with a round step down to its middle. */
function wall(low: number, high: number, from: number): THREE.Shape {
  const half = TRAY.half - TRAY.end + 0.2;
  const s = new THREE.Shape()
    .moveTo(-half, 0)
    .lineTo(half, 0)
    .lineTo(half, high)
    .lineTo(from + 3.4, high);
  s.bezierCurveTo(from + 0.6, high, from + 2.2, low, from - 1.4, low).lineTo(-from + 1.4, low);
  s.bezierCurveTo(-from - 2.2, low, -from - 0.6, high, -from - 3.4, high).lineTo(-half, high);
  return s.closePath();
}
const slab = (shape: THREE.Shape, thick: number, z: number): THREE.BufferGeometry =>
  bare(
    new THREE.ExtrudeGeometry(shape, {
      depth: thick - 0.3,
      bevelSize: 0.15,
      bevelThickness: 0.15,
      bevelOffset: -0.15,
      bevelSegments: 1,
      curveSegments: 8,
    }).translate(0, 0, z - thick / 2 + 0.15),
  );

/** `n` cells side by side in their tray, + to the right in the first and every other one. */
function cells(n: number): ModuleModel {
  const deep = n * TRAY.each + 2 * TRAY.side - 0.6;
  const middle = GAP + deep / 2;
  const at = Array.from({ length: n }, (_, i) => ({ z: middle + (i - (n - 1) / 2) * TRAY.each, way: i % 2 ? -1 : 1 }));
  /** Something made for a cell with + to the right, in the place of each. */
  const eachWay = (make: () => THREE.BufferGeometry): THREE.BufferGeometry =>
    mergeGeometries(
      at.map(({ z, way }) =>
        make()
          .rotateY(way < 0 ? Math.PI : 0)
          .translate(0, CELL_Y, z),
      ),
    )!;
  const shapes: Shape[] = [
    {
      name: 'tray',
      material: BLACK,
      geometry: () => {
        const { half, end, floor, high, low, side } = TRAY;
        const ends = [-1, 1].map((way) =>
          lay(
            moulded(roundedBox(high, deep, 1.6, 4), [
              [-end / 2, 0.35],
              [-end / 2 + 0.3, 0],
              [end / 2 - 0.3, 0],
              [end / 2, 0.35],
            ]),
          ).translate(way * (half - end / 2), high / 2, middle),
        );
        const sides = [GAP + side / 2, GAP + deep - side / 2].map((z) => slab(wall(low, high - 0.5, 15), side, z));
        const between = at.slice(1).map(({ z }) => slab(wall(4.2, high - 1.6, 21), 0.9, z - TRAY.each / 2));
        const base = bare(block(2 * (half - end) + 0.4, floor, deep - 0.4, 0, floor / 2, middle));
        return mergeGeometries([...ends, ...sides, ...between, base])!;
      },
    },
    {
      name: 'cells',
      material: STEEL,
      geometry: () =>
        eachWay(() =>
          lay(
            turned(
              [
                [0, PLUS_X - AA.nub - AA.long],
                [AA.radius - 0.7, PLUS_X - AA.nub - AA.long],
                [AA.radius - 0.1, PLUS_X - AA.nub - AA.long + 0.6],
                [AA.radius - 0.1, PLUS_X - AA.nub - 0.6],
                [AA.radius - 0.7, PLUS_X - AA.nub],
                [2.9, PLUS_X - AA.nub],
                [2.7, PLUS_X - 0.3],
                [2.4, PLUS_X],
                [0, PLUS_X],
              ],
              36,
            ),
          ),
        ),
    },
    {
      name: 'wraps',
      material: aaLabel,
      geometry: () =>
        eachWay(() =>
          lay(
            turned(
              [
                [AA.radius, PLUS_X - AA.nub - AA.long + 0.6],
                [AA.radius, PLUS_X - AA.nub - 0.6],
              ],
              48,
            ),
          ),
        ),
    },
    {
      name: 'springs',
      material: TIN,
      geometry: () => {
        const from = -TRAY.half + TRAY.end;
        const long = PLUS_X - AA.nub - AA.long - from;
        const turns = 4;
        const steps = turns * 14;
        return mergeGeometries([
          eachWay(() =>
            bare(
              tube(
                Array.from({ length: steps + 1 }, (_, i) => {
                  const [a, r] = [(i / 14) * Math.PI * 2, 4.6 - (1.4 * i) / steps];
                  return new THREE.Vector3(from + 0.3 + ((long - 0.5) * i) / steps, r * Math.cos(a), r * Math.sin(a));
                }),
                0.33,
                6,
              ),
            ),
          ),
          // The plates each + end is against, and the rivets that hold them, seen from outside.
          eachWay(() =>
            bare(new THREE.CylinderGeometry(3.4, 3.4, 0.5, 18).rotateZ(Math.PI / 2)).translate(PLUS_X + 0.3, 0, 0),
          ),
          eachWay(() =>
            bare(
              lay(
                turned(
                  [
                    [2.5, 0],
                    [2.3, 0.25],
                    [1.2, 0.3],
                    [0.8, 0.12],
                    [0, 0.1],
                  ],
                  18,
                ),
              ),
            ).translate(TRAY.half, 0, 0),
          ),
        ])!;
      },
    },
  ];
  return battery(shapes, { x0: -TRAY.half - 5.2, x1: TRAY.half + 0.3, top: CELL_Y + AA.radius + 0.1 }, deep, (lane) => {
    const x = TRAY.half + (lane ? 2.2 : 4);
    return [
      [24, 0.8, lane ? 5.4 : 3.6],
      [x - 0.8, 1.2, lane ? 8.4 : 7],
      [x, 2.6, lane ? 11.4 : 12.4],
      [TRAY.half - 0.6, 3.4, lane ? 13.2 : 14.9],
    ];
  });
}
export const BATTERY_2AA = cells(2);
export const BATTERY_4AA = cells(4);

// ---- a coin cell ----

/** Its holder: round at the right end, about the cell; and the cell. */
const HOLDER = { x0: -15.5, radius: 12.4, x: 2.4, high: 5.2, floor: 1.6 };
const COIN = { radius: 10, high: 3.2 };
const COIN_Z = GAP + HOLDER.radius;
const COIN_TOP = HOLDER.floor + COIN.high;

const coinFace = once(() =>
  label(18.4, 18.4, (g) => {
    g.fillStyle = '#c6cace';
    g.fillRect(0, 0, 18.4, 18.4);
    // Brushed round, as they are.
    for (let r = 0.4; r < 9.6; r += 0.22) {
      g.strokeStyle = `rgba(70, 74, 80, ${0.05 + 0.05 * Math.abs(Math.sin(r * 9))})`;
      g.lineWidth = 0.1;
      g.beginPath();
      g.arc(9.2, 9.2, r, 0, Math.PI * 2);
      g.stroke();
    }
    const dark = '#4a4e54';
    words(g, '+', 9.2, 3.4, 3.4, dark);
    words(g, 'CR2032', 9.2, 7.6, 2.5, dark);
    words(g, '3 V', 9.2, 11.2, 2.1, dark);
    words(g, 'BREDBORD', 9.2, 14.2, 1.35, dark);
  }),
);

export const BATTERY_COIN: ModuleModel = battery(
  [
    {
      name: 'holder',
      material: BLACK,
      geometry: () => {
        const { x0, x, radius, high, floor } = HOLDER;
        const outline = new THREE.Shape().moveTo(x0 + 0.8, -radius).lineTo(x, -radius);
        outline.absarc(x, 0, radius, -Math.PI / 2, Math.PI / 2, false);
        outline
          .lineTo(x0 + 0.8, radius)
          .quadraticCurveTo(x0, radius, x0, radius - 0.8)
          .lineTo(x0, -radius + 0.8);
        outline.quadraticCurveTo(x0, -radius, x0 + 0.8, -radius);
        const extrude = (shape: THREE.Shape, from: number, to: number): THREE.BufferGeometry =>
          bare(
            new THREE.ExtrudeGeometry(shape, {
              depth: to - from - 0.5,
              bevelSize: 0.25,
              bevelThickness: 0.25,
              bevelOffset: -0.25,
              bevelSegments: 2,
              curveSegments: 24,
            })
              .rotateX(-Math.PI / 2)
              .translate(0, from + 0.25, COIN_Z),
          );
        const rim = outline.clone();
        rim.holes.push(new THREE.Path().absarc(x, 0, COIN.radius + 0.55, 0, Math.PI * 2, true));
        return mergeGeometries([
          extrude(outline, 0, floor),
          extrude(rim, floor - 0.3, high),
          // Two ridges across its flat end.
          ...[-13.3, -11.8].map((rx) => bare(block(0.7, 0.6, 17, rx, high + 0.1, COIN_Z))),
        ])!;
      },
    },
    {
      name: 'coin',
      material: STEEL,
      geometry: () =>
        turned(
          [
            [0, HOLDER.floor],
            [COIN.radius - 0.6, HOLDER.floor],
            [COIN.radius, HOLDER.floor + 0.7],
            [COIN.radius, COIN_TOP - 0.5],
            [COIN.radius - 0.5, COIN_TOP],
            [0, COIN_TOP],
          ],
          48,
        ).translate(HOLDER.x, 0, COIN_Z),
    },
    {
      name: 'coin-face',
      material: coinFace,
      geometry: () =>
        new THREE.CircleGeometry(9.2, 48).rotateX(-Math.PI / 2).translate(HOLDER.x, COIN_TOP + 0.02, COIN_Z),
    },
    {
      // The spring that presses on it from the flat end, and two lips that keep it in at the other.
      name: 'spring',
      material: TIN,
      geometry: () =>
        mergeGeometries([
          block(4.6, 0.35, 5.4, HOLDER.x - COIN.radius - 0.6, HOLDER.high + 0.12, COIN_Z),
          block(1.8, 0.35, 3.6, HOLDER.x - COIN.radius + 2.2, COIN_TOP + 0.3, COIN_Z),
        ])!,
    },
    {
      name: 'lips',
      material: BLACK,
      geometry: () =>
        mergeGeometries(
          [-0.75, 0.75].map((a) =>
            block(2.4, 0.9, 4.4, 0, 0, 0)
              .translate(COIN.radius + 0.1, HOLDER.high - 0.05, 0)
              .rotateY(a)
              .translate(HOLDER.x, 0, COIN_Z),
          ),
        )!,
    },
  ],
  { x0: HOLDER.x0 - 5.2, x1: HOLDER.x + HOLDER.radius + 0.1, top: HOLDER.high + 0.5 },
  2 * HOLDER.radius,
  (lane) => {
    const x = -HOLDER.x0 + (lane ? 2.2 : 4);
    return [
      [11.5, 0.8, lane ? 5.4 : 3.6],
      [x - 0.8, 0.9, lane ? 9 : 7.6],
      [x, 1.6, lane ? 13.4 : 14.4],
      [-HOLDER.x0 - 0.6, 2.4, lane ? 16.6 : 18.4],
    ];
  },
);
