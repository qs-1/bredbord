// The 1.8" TFT screen, 160 × 128 dots (ST7735), to its datasheet's drawing: a blue board 35 × 56 mm with its header on
// a short edge, and the panel on it in a white frame, open at the end where its film comes out.
//
// Local frame: pin 1 (GND) at the left, the pins along x and the board reaching out towards +z. As on a real one the
// picture's top is towards pin 1 and its right towards the header, so the landscape picture reads turned on the desk.

import * as THREE from 'three';
import { BOARD_HEIGHT as H, PITCH } from '../engine/breadboard';
import { TFT_PIN_NAMES } from '../engine/parts';
import type { Piece } from './batcher';
import { board, PCB_TOP, pinX, plain, SPACER, type Shape } from './modules/kit';
import { rounds } from './modules/smd';
import { boxObstacle, type Obstacle } from './routing';
import { block, cached, centroid, mergeGeometries, placement } from './solids';

const PINS = TFT_PIN_NAMES.length;
/** Its edges: the pins are 1.5 mm in from the end. */
const EDGE = { x: 17.5, z0: -1.5, z1: 54.5 };
const HOLES = [-15, 15].flatMap((x) => [1, 52].map((z) => [x, z] as const));
/** The panel's frame. */
const FRAME = { x: 17, z0: 3.6, z1: 49.43, height: 2.25, rim: 0.9 };
/** The picture's area, its long side away from the header. */
const PICTURE = { width: 35.04, height: 28.03, z: FRAME.z0 + 2.83 + 35.04 / 2 };
/** The upper glass, over the picture; past it the lower one shows, with the chip that drives it. */
const GLASS = { z0: FRAME.z0 + FRAME.rim, z1: 43.2 };
const GLASS_TOP = PCB_TOP + 2.05;
const FILM = { x: 10.25, z0: 45.9 };
export const TFT_MIDDLE = new THREE.Vector3(0, GLASS_TOP, PICTURE.z);

/**
 * The picture's area in the module's frame, `lift` above the glass, with its top row at v = 0 (rows as they're sent,
 * top first) and its top towards pin 1.
 */
export function tftScreenGeometry(lift: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(PICTURE.width, PICTURE.height)
    .rotateX(-Math.PI / 2)
    .rotateY(Math.PI / 2)
    .translate(0, GLASS_TOP + lift, PICTURE.z);
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  return g;
}

/** Its outline: a box with its corners cut off. */
function outline(): THREE.Shape {
  const { x, z0, z1 } = EDGE;
  const cut = 1;
  const s = new THREE.Shape();
  s.moveTo(-x + cut, -z0);
  for (const [px, pz] of [
    [x - cut, z0],
    [x, z0 + cut],
    [x, z1 - cut],
    [x - cut, z1],
    [-x + cut, z1],
    [-x, z1 - cut],
    [-x, z0 + cut],
  ])
    s.lineTo(px, -pz);
  s.closePath();
  for (const [hx, hz] of HOLES) s.holes.push(new THREE.Path().absellipse(hx, -hz, 1, 1, 0, Math.PI * 2));
  return s;
}

/** A box from its edges, `y0` to `y1` up from the board. */
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.BufferGeometry =>
  block(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, PCB_TOP + (y0 + y1) / 2, (z0 + z1) / 2);

const SHAPES: readonly Shape[] = [
  ...board({
    x0: -EDGE.x,
    x1: EDGE.x,
    z0: EDGE.z0,
    z1: EDGE.z1,
    color: 'cobalt',
    pins: TFT_PIN_NAMES,
    names: 'none',
    holes: HOLES,
    hole: 2,
    shape: outline,
    print(p) {
      const x = TFT_PIN_NAMES.map((_, i) => pinX(i, PINS));
      rounds(p, '#c9ccd1', 0.92, ...x.slice(1).map((at) => [at, 0] as const));
      p.g.fillStyle = '#c9ccd1';
      p.g.fillRect(p.x(x[0] - 0.86), p.z(-0.86), p.mm(1.72), p.mm(1.72));
      // Close by the pins, for the frame not to stand in front of them.
      TFT_PIN_NAMES.forEach((name, i) => p.text(name, x[i], 1.52, 0.88));
      p.text('1.8" 128×160 RGB TFT', 0, 52.1, 1.5);
    },
  }),
  {
    name: 'frame',
    material: plain(0xe9e8e3, 0.5),
    geometry: () => {
      const { x, z0, z1, height, rim } = FRAME;
      return mergeGeometries([
        box(-x, -x + rim, 0, height, z0, z1),
        box(x - rim, x, 0, height, z0, z1),
        // The end by the header, lower over its middle, and the two corners by the film.
        box(-x, -5, 0, height, z0, z0 + rim),
        box(5, x, 0, height, z0, z0 + rim),
        box(-5, 5, 0, height - 0.9, z0, z0 + rim),
        ...[-1, 1].map((s) => box(s < 0 ? -x : x - 2.6, s < 0 ? -x + 2.6 : x, 0, height, z1 - 1.8, z1)),
        // The light guide under it all.
        box(-x + 0.2, x - 0.2, 0, 0.7, z0 + 0.2, z1 - 0.4),
      ])!;
    },
  },
  {
    // The lower glass and its chip, in black tape; the dark slot in the frame by the header.
    name: 'ledge',
    material: plain(0x111214, 0.28, 0.1),
    geometry: () =>
      mergeGeometries([
        box(-FRAME.x + FRAME.rim, FRAME.x - FRAME.rim, 0.7, 1.35, GLASS.z1, FRAME.z1 - 0.5),
        box(-9, 9, 1.35, 1.65, GLASS.z1 + 0.5, GLASS.z1 + 1.5),
        box(-4.9, 4.9, 1.35, 1.5, FRAME.z0 + 0.1, FRAME.z0 + FRAME.rim),
      ])!,
  },
  {
    name: 'glass',
    material: plain(0x0b0c0f, 0.07, 0.2),
    geometry: () => {
      const x = FRAME.x - FRAME.rim - 0.1;
      return mergeGeometries([
        box(-x, x, 0.7, GLASS_TOP - PCB_TOP, GLASS.z0, GLASS.z1),
        // What's under the picture: the same black, so a screen that's off is one dark glass.
        tftScreenGeometry(0.02),
      ])!;
    },
  },
  {
    name: 'film',
    material: plain(0xb9731f, 0.42),
    geometry: () =>
      mergeGeometries([
        box(-FILM.x, FILM.x, 1.36, 1.5, FILM.z0, FRAME.z1 + 0.25),
        box(-FILM.x, FILM.x, 0, 1.5, FRAME.z1 + 0.15, FRAME.z1 + 0.3),
      ])!,
  },
  {
    // The film's contacts, along the glass.
    name: 'contacts',
    material: plain(0xc3c7cc, 0.35, 0.8),
    geometry: () => box(-FILM.x, FILM.x, 1.36, 1.54, FILM.z0 - 0.7, FILM.z0),
  },
  {
    // The tracks that show through it.
    name: 'film-lines',
    material: plain(0x7d4a12, 0.5),
    geometry: () =>
      mergeGeometries(
        Array.from({ length: 6 }, (_, i) => {
          const at = -8.2 + i * 3.3;
          return box(at, at + 0.5, 1.5, 1.52, FILM.z0 + 0.1, FRAME.z1 + 0.2);
        }),
      )!,
  },
];

export function tftPieces(pins: readonly THREE.Vector3[]): Piece[] {
  const matrix = placement(pins[0], pins[PINS - 1], centroid(pins));
  return SHAPES.map(({ name, geometry, material }) => ({
    key: `tft-${name}`,
    geometry: cached(`tft-${name}`, geometry),
    material: typeof material === 'function' ? material() : material,
    matrix,
  }));
}

export function tftObstacles(pins: readonly THREE.Vector3[]): Obstacle[] {
  const c = centroid(pins);
  const way = pins[PINS - 1].x >= pins[0].x ? 1 : -1;
  const [a, b] = [c.z + way * EDGE.z0, c.z + way * EDGE.z1];
  return [
    boxObstacle(
      c.x - EDGE.x,
      c.x + EDGE.x,
      Math.min(a, b),
      Math.max(a, b),
      H + PCB_TOP + FRAME.height + 0.3,
      H + SPACER,
    ),
    boxObstacle(c.x - (PINS / 2) * PITCH, c.x + (PINS / 2) * PITCH, c.z - 1.25, c.z + 1.25, H + SPACER),
  ];
}
