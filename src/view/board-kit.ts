// What the small microcontroller boards have in common: two rows of pins they stand on, a USB socket over one end, a
// push button, and tracks that fan out from the chip to the pins.

import * as THREE from 'three';
import { BOARD_HEIGHT as H, PITCH } from '../engine/breadboard';
import type { Piece } from './batcher';
import { epoxyMaterial } from './materials';
import { header, plain, SPACER, type Print, type Shape } from './modules/kit';
import { moved, row, tracks, type Smd } from './modules/smd';
import { boxObstacle, type Obstacle } from './routing';
import { block, cached, centroid, mergeGeometries, moulded, placement, roundedBox } from './solids';

/** A board on two rows of pins along x, pin 1 at -x in the row towards +z. */
export interface TwoRows {
  /** How many pins each row has, and how far it is from the middle. */
  pins: number;
  row: number;
  /** The room it takes, from its middle: half its length with what sticks out, half its width, and its height. */
  half: number;
  side: number;
  height: number;
}

/** Where each pin is, and which side it's on, by the names in order. */
export const pinsOf = (
  { pins, row: out }: TwoRows,
  names: readonly string[],
): { name: string; x: number; z: number }[] =>
  names.map((name, i) => ({
    name,
    x: ((i < pins ? i : 2 * pins - 1 - i) - (pins - 1) / 2) * PITCH,
    z: i < pins ? out : -out,
  }));

/** Its two headers, soldered through a board whose top is at `top`. */
export const headers = ({ pins, row: out }: TwoRows, top?: number): Shape[] =>
  [1, -1].flatMap((side) =>
    moved(header(pins, top), new THREE.Matrix4().makeTranslation(0, 0, side * out)).map((s) => ({
      ...s,
      name: `${s.name}${side}`,
    })),
  );

export function boardPieces(
  name: string,
  { pins: n }: TwoRows,
  shapes: readonly Shape[],
  pins: readonly THREE.Vector3[],
): Piece[] {
  const matrix = placement(pins[0], pins[n - 1], centroid(pins));
  return shapes.map((s) => ({
    key: `${name}-${s.name}`,
    geometry: cached(`${name}-${s.name}`, s.geometry),
    material: typeof s.material === 'function' ? s.material() : s.material,
    matrix,
  }));
}

/** The room it takes: wires pass under it, between its rows of pins. */
export function boardObstacles(
  { pins: n, row: out, half, side, height }: TwoRows,
  pins: readonly THREE.Vector3[],
): Obstacle[] {
  const { x, z } = centroid(pins);
  return [
    boxObstacle(x - half, x + half, z - side, z + side, H + height, H + SPACER),
    ...[-1, 1].map((s) =>
      boxObstacle(x - (n / 2) * PITCH, x + (n / 2) * PITCH, z + s * out - 1.25, z + s * out + 1.25, H + SPACER),
    ),
  ];
}

/** A USB socket lying on a board, its mouth at `x` facing `way` along x. */
export function usbSocket(o: {
  x: number;
  way: 1 | -1;
  length: number;
  width: number;
  height: number;
  /** The top of the board. */
  top: number;
}): Shape[] {
  const { x, way, length, width, height, top } = o;
  const y = top + 0.05 + height / 2;
  /** `out` from the mouth, into the socket. */
  const at = (out: number): number => x - way * out;
  return [
    {
      name: 'usb',
      material: plain(0xd2d5da, 0.24, 1),
      geometry: () =>
        mergeGeometries([
          // Its lips stand out a little all round.
          moulded(roundedBox(height, width, 0.7), [
            [0, 0],
            [0.35, 0],
            [0.6, 0.12],
            [length - 0.1, 0.12],
            [length, 0.22],
          ])
            .rotateZ(way * (Math.PI / 2))
            .translate(x, y, 0),
          // The feet it's soldered down by.
          ...[length * 0.32, length * 0.86].flatMap((out) =>
            [-1, 1].map((side) => block(1.5, 0.5, 0.9, at(out), top + 0.2, side * (width / 2 + 0.2))),
          ),
          ...row(5).map((i) => block(1.1, 0.16, 0.3, at(length + 0.45), top + 0.08, i * 0.7)),
        ])!,
    },
    {
      name: 'usb-mouth',
      material: plain(0x111214, 0.8),
      geometry: () =>
        mergeGeometries([
          new THREE.BoxGeometry(0.06, height - 0.8, width - 0.9).translate(x + way * 0.01, y, 0),
          // The springs cut into its top.
          ...[-1, 1].flatMap((side) => [
            new THREE.BoxGeometry(1.5, 0.04, 0.22).translate(
              at(length * 0.42),
              top + height - 0.07,
              side * width * 0.24,
            ),
            new THREE.BoxGeometry(1.5, 0.04, 0.22).translate(
              at(length * 0.42),
              top + height - 0.07,
              side * (width * 0.24 + 0.9),
            ),
            new THREE.BoxGeometry(0.22, 0.04, 1.1).translate(
              at(length * 0.42 + 0.75),
              top + height - 0.07,
              side * (width * 0.24 + 0.45),
            ),
          ]),
        ])!,
    },
    {
      name: 'usb-tongue',
      material: epoxyMaterial,
      geometry: () => new THREE.BoxGeometry(0.08, height * 0.26, width * 0.6).translate(x + way * 0.02, y, 0),
    },
  ];
}

/** A push button in a tin frame, long along x, with a pale cap: round, or as long as `cap` says. */
export function pushButton(
  [x, z, turn]: readonly [number, number, number],
  o: { length: number; width: number; height: number; cap: readonly [length: number, width: number] },
): Smd {
  const { length, width, height, cap } = o;
  const corners = [-1, 1].flatMap((a) => [-1, 1].map((b) => [a, b] as const));
  return {
    x,
    z,
    turn,
    print(g) {
      g.fillStyle = '#c3c7cc';
      for (const [a, b] of corners) g.fillRect(a * (length / 2 + 0.25) - 0.5, b * (width / 2 - 0.45) - 0.4, 1, 0.8);
      g.fillStyle = '#c4c7cb';
      g.fillRect(-length / 2, -width / 2, length, width);
      g.fillStyle = '#85888d';
      g.fillRect(-cap[0] / 2 - 0.25, -cap[1] / 2 - 0.25, cap[0] + 0.5, cap[1] + 0.5);
    },
    build(put) {
      put.body(0xe9e6dc, block(length - 0.1, height - 0.35, width - 0.1, 0, height / 2 - 0.1, 0, 0.1));
      put.metal(
        block(length, 0.3, width, 0, height - 0.15, 0),
        ...corners.map(([a, b]) => block(0.9, 0.2, 0.6, a * (length / 2 + 0.2), 0.1, b * (width / 2 - 0.45))),
      );
      const r = Math.min(...cap) / 2;
      put.body(
        0xf0ede4,
        moulded(roundedBox(cap[0], cap[1], r - 0.02, 6), [
          [0, 0],
          [0.45, 0],
          [0.6, 0.15],
        ]).translate(0, height, 0),
      );
    },
  };
}

/**
 * Tracks from pins to a chip: in from each pin, then along to the chip, the furthest pin nearest its middle, so that
 * none of them cross. `edge` is how far the chip reaches from its middle `z` away from its middle line.
 */
export function fan(
  p: Print,
  colors: { copper: string; gap: string },
  pins: readonly { x: number; z: number }[],
  chip: { x: number; edge: (z: number) => number },
  lanes: { from: number; step: number },
): void {
  const lines: [number, number][][] = [];
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      const mine = pins
        .filter(({ x, z }) => z * side > 0 && (x - chip.x) * end > chip.edge(lanes.from))
        .sort((a, b) => Math.abs(a.x - chip.x) - Math.abs(b.x - chip.x));
      mine.forEach(({ x, z }, i) => {
        const lane = side * (lanes.from - i * lanes.step);
        if (lane * side < 0.2) return;
        const bend = 0.9;
        lines.push([
          [x, z],
          [x, lane + side * bend],
          [x - end * bend, lane],
          [chip.x + end * chip.edge(Math.abs(lane)), lane],
        ]);
      });
      // Those beside the chip go straight in.
      for (const { x, z } of pins.filter((q) => q.z * side > 0 && Math.abs(q.x - chip.x) <= chip.edge(lanes.from)))
        lines.push([
          [x, z],
          [x, side * (lanes.from + 0.6)],
        ]);
    }
  // The bare gap along both sides of each, and then the copper.
  tracks(p, colors.gap, 0.4, ...lines);
  tracks(p, colors.copper, 0.22, ...lines);
}
