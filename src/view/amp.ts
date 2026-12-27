// The I2S amplifier, a MAX98357A on a blue board 17.78 × 19.05 mm, its parts where its maker's board file has them, and
// a small speaker on two wires from its screw terminal.
//
// Local frame: pin 1 (LRC) at the left and the pins along x. The board reaches out towards -z, as a real one does; one
// from a circuit saved before that was put right (`AmpDef.toward`) still reaches towards +z.

import * as THREE from 'three';
import { BOARD_HEIGHT as H, PITCH, specOf } from '../engine/breadboard';
import type { BoardDoc, HoleRef } from '../engine/circuit';
import { AMP_PIN_NAMES, type AmpDef } from '../engine/parts';
import type { Piece } from './batcher';
import { tube } from './geometry';
import { WIRE_HEX } from './materials';
import { PCB_TOP, plain, SPACER, type Print, type Shape } from './modules/kit';
import { capacitor, flatChip, populated, resistor, rounds, SILK, TRACK, tracks, type Smd } from './modules/smd';
import { SPEAKER_RADIUS, SPEAKER_TOP, speakerShapes, SPEAKER_TAB } from './modules/speaker';
import { boxObstacle, type Obstacle } from './routing';
import { block, cached, centroid, mergeGeometries, placement } from './solids';

const PINS = AMP_PIN_NAMES.length;
/** Its size, and how far its header is from the edge by it. */
const [WIDTH, DEPTH, INSET] = [17.78, 19.05, 2.54];
/** How far it reaches out from its pins. */
const REACH = DEPTH - INSET;
/** The screw terminal, 3.5 mm from wire to wire. */
const TERMINAL = { x: 7, z: 6.6, y: 8.5, at: 15.49, pitch: 1.75 };
/** From the pins to the speaker's middle, where nothing is in its way. */
const SPEAKER_AT = REACH + 4 + SPEAKER_RADIUS;
/** What a speaker on the breadboard lies on: the wires there, more or less. */
const ON_BOARD = SPACER - 0.4;

/** Which way along z the board goes in its own frame. */
type Way = -1 | 1;
const wayOf = (def: AmpDef): Way => (def.toward ? 1 : -1);

function shapesOf(way: Way): Shape[] {
  /** A place in the board file, whose x goes along the pins from the left and y in from the edge by them. */
  const at = (x: number, y: number, turn = 0): [number, number, number] => [x - WIDTH / 2, way * (y - INSET), turn];
  const flat = (x: number, y: number): [number, number] => [at(x, y)[0], at(x, y)[1]];
  const line = (...points: [number, number][]): [number, number][] => points.map(([x, y]) => flat(x, y));
  const holes = [flat(2.54, 16.51), flat(15.24, 16.51)];
  const pins = AMP_PIN_NAMES.map((name, i) => ({ name, x: 1.27 + i * PITCH }));
  const parts: Smd[] = [
    flatChip(at(8.89, 7.62), { size: 3, height: 0.8, pitch: 0.5, sides: 4, pads: 0.5, marks: ['98357A'], mark: 0.5 }),
    resistor(at(13.716, 5.334), '0805', '105'),
    capacitor(at(12.7, 8.128, 1), '0805'),
    capacitor(at(14.732, 8.128, 1), '0805'),
    // Two beads that keep the switching out of the speaker's wires, and a capacitor from each to ground.
    capacitor(at(11.43, 10.922), '0805', undefined, '#4a4d57'),
    capacitor(at(6.35, 10.922), '0805', undefined, '#4a4d57'),
    capacitor(at(2.54, 10.922), '0805', undefined, '#cfc9ba'),
    capacitor(at(15.113, 10.922), '0805', undefined, '#cfc9ba'),
  ];
  const print = (p: Print): void => {
    tracks(
      p,
      TRACK,
      0.3,
      line([1.27, 2.54], [1.27, 5.5], [2.1, 6.3], [6.6, 6.3], [7.3, 6.9]),
      line([3.81, 2.54], [3.81, 5.1], [4.5, 5.8], [7.7, 5.8], [8.1, 6.2]),
      line([6.35, 2.54], [6.35, 4.5], [7.2, 5.3], [8.6, 5.3], [8.6, 6.1]),
      line([8.89, 2.54], [8.89, 4.8], [9.1, 5], [9.1, 6.1]),
      line([11.43, 2.54], [11.43, 4.3], [10, 5.7], [9.65, 6.1]),
    );
    tracks(
      p,
      TRACK,
      0.7,
      line([16.51, 2.54], [16.51, 6.4], [15.7, 7.2], [12.7, 7.2]),
      line([8.4, 9.1], [8.4, 10], [7.4, 10.9]),
      line([9.4, 9.1], [9.4, 10], [10.4, 10.9]),
      line([5.4, 10.9], [5.4, 13.7], [7.1, 15.4]),
      line([12.4, 10.9], [12.4, 13.7], [10.6, 15.4]),
    );
    // Gold round every hole.
    for (const hole of holes) {
      rounds(p, SILK, 2.1, hole);
      rounds(p, '#155a9a', 1.9, hole);
      rounds(p, '#d3bf8f', 1.6, hole);
    }
    rounds(p, '#d3bf8f', 0.98, ...pins.map(({ x }) => flat(x, INSET)));
    rounds(p, '#3c4a2e', 0.9, flat(16.637, 8), flat(6.477, 17.78));
    rounds(p, '#d9d2ba', 0.5, flat(16.637, 8), flat(6.477, 17.78));
    // The names go by turns on either side of the pins, for all of them to fit.
    pins.forEach(({ name, x }, i) =>
      p.text(name, ...flat(x + (i ? (i === PINS - 1 ? -0.1 : 0) : 0.4), i % 2 ? 0.78 : 4.36), 1),
    );
    ['MAX', '98357A', 'I2S AMP'].forEach((words, i) => {
      const [x, z] = flat(3.75, 7.75);
      p.text(words, x, z + (i - 1) * 1.55, 1.05);
    });
    p.outline(-3.5, Math.min(way * 9.55, way * 16.3), 3.5, Math.max(way * 9.55, way * 16.3), 0.2);
    for (const [words, x] of [
      ['−', 4.0],
      ['+', 13.65],
    ] as const) {
      const [sx, sz] = flat(x, 13.46);
      rounds(p, SILK, 0.88, [sx, sz]);
      rounds(p, '#155a9a', 0.68, [sx, sz]);
      p.text(words, sx, sz, 1.05);
    }
  };
  const [z0, z1] = [way * -INSET, way * REACH].sort((a, b) => a - b);
  /** The terminal's middle, and the face its wires go in at. */
  const middle = way * (TERMINAL.at - INSET);
  const face = middle + (way * TERMINAL.z) / 2;
  const each = (make: (x: number) => THREE.BufferGeometry[]): THREE.BufferGeometry =>
    mergeGeometries([-1, 1].flatMap((side) => make(side * TERMINAL.pitch)))!;
  const { x: tx, y: ty, z: tz } = TERMINAL;
  return [
    ...populated(
      {
        x0: -WIDTH / 2,
        x1: WIDTH / 2,
        z0,
        z1,
        color: 'cobalt',
        pins: AMP_PIN_NAMES,
        names: 'none',
        corner: 2.54,
        holes,
        hole: 2.5,
        print,
      },
      parts,
    ),
    {
      name: 'terminal',
      material: plain(0x2468b4, 0.45),
      geometry: () =>
        mergeGeometries([
          block(tx, 5.4, tz - 0.5, 0, PCB_TOP + 2.7, middle - way * 0.25, 0.12),
          block(tx + 0.2, ty - 5.2, tz, 0, PCB_TOP + (ty + 5.2) / 2, middle, 0.2),
        ])!,
    },
    {
      name: 'terminal-holes',
      material: plain(0x0d1a2b, 0.8),
      geometry: () =>
        each((x) => [
          new THREE.BoxGeometry(2.7, 3.9, 0.06).translate(x, PCB_TOP + 2.7, face - way * 0.48),
          new THREE.CylinderGeometry(1.5, 1.5, 0.04, 24).translate(x, PCB_TOP + ty + 0.01, middle),
          // The slot in the screw.
          new THREE.BoxGeometry(2.3, 0.04, 0.42).rotateY(x > 0 ? 0.5 : -0.25).translate(x, PCB_TOP + ty + 0.06, middle),
        ]),
    },
    {
      name: 'terminal-metal',
      material: plain(0xc6c9ce, 0.3, 0.9),
      geometry: () =>
        each((x) => [
          new THREE.CylinderGeometry(1.28, 1.28, 0.04, 24).translate(x, PCB_TOP + ty + 0.03, middle),
          new THREE.BoxGeometry(2.3, 1.3, 0.08).translate(x, PCB_TOP + 1.5, face - way * 0.45),
        ]),
    },
  ];
}

const made = new Map<Way, Shape[]>();
const shapes = (way: Way): Shape[] => made.get(way) ?? made.set(way, shapesOf(way)).get(way)!;

/** Where the speaker's middle is: how far out from the pins, and how high it lies. Off the breadboard it's on the desk. */
const speakerAt = (facing: number | undefined): { out: number; y: number } =>
  facing === undefined ? { out: SPEAKER_AT, y: ON_BOARD } : { out: facing, y: -H };

/** One of the speaker's wires, from the terminal and down to the rim. */
function lead(way: Way, side: -1 | 1, facing: number | undefined): THREE.BufferGeometry {
  const { out, y } = speakerAt(facing);
  const end = out - SPEAKER_RADIUS + SPEAKER_TAB.in;
  const from = TERMINAL.at - INSET + TERMINAL.z / 2 - 1;
  const v = (x: number, up: number, along: number): THREE.Vector3 => new THREE.Vector3(side * x, up, way * along);
  const path = new THREE.CatmullRomCurve3([
    v(TERMINAL.pitch, PCB_TOP + 2.2, from),
    v(TERMINAL.pitch, PCB_TOP + 2.3, from + 2),
    v(2.5, Math.max((PCB_TOP + y) / 2 + 1.4, y + 2.4), from + 3.8),
    v(SPEAKER_TAB.x, y + 0.9, Math.max(end - 2.6, from + 4.6)),
    v(SPEAKER_TAB.x, y + SPEAKER_TAB.y, end),
  ]);
  return tube(path.getPoints(28), 0.6, 8);
}

export function ampPieces(def: AmpDef, pins: readonly THREE.Vector3[], facing?: number): Piece[] {
  const way = wayOf(def);
  const matrix = placement(pins[0], pins[PINS - 1], centroid(pins));
  const { out, y } = speakerAt(facing);
  const there = matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, y, way * out));
  const name = `amp${way < 0 ? '' : '-toward'}`;
  const on = facing === undefined ? 'part' : 'foot';
  const far = facing === undefined ? 'up' : facing.toFixed(1);
  const piece = (key: string, s: Shape, m: THREE.Matrix4): Piece => ({
    key,
    geometry: cached(key, s.geometry),
    material: typeof s.material === 'function' ? s.material() : s.material,
    matrix: m,
  });
  return [
    ...shapes(way).map((s) => piece(`${name}-${s.name}`, s, matrix)),
    ...speakerShapes(on).map((s) => piece(`amp-speaker-${s.name}-${on}`, s, there)),
    ...([1, -1] as const).map((side) =>
      piece(
        `${name}-lead-${side}-${far}`,
        {
          name: 'lead',
          material: plain(side > 0 ? WIRE_HEX.red : 0x232427, 0.55),
          geometry: () => lead(way, side, facing),
        },
        matrix,
      ),
    ),
  ];
}

/** Which way along the desk's z it reaches. */
const deskWay = (def: AmpDef, pins: readonly THREE.Vector3[]): Way =>
  pins[PINS - 1].x >= pins[0].x === wayOf(def) > 0 ? 1 : -1;

/**
 * How far from the pins its speaker's middle lies on the desk, past the edge of the breadboard, mm. Undefined if it
 * lies on a breadboard.
 */
export function speakerOnDesk(
  def: AmpDef,
  pins: readonly HoleRef[],
  at: readonly THREE.Vector3[],
  boards: readonly BoardDoc[],
): number | undefined {
  if (at.length < PINS) return undefined;
  const { x, z } = centroid(at);
  const way = deskWay(def, at);
  const sides = boards.map((b) => ({ b, half: specOf(b).length / 2, deep: specOf(b).width / 2 }));
  const own =
    sides.find(({ b }) => b.id === pins[0]?.board) ??
    sides.find(({ b, half, deep }) => Math.abs(z - b.z) < deep && Math.abs(x - b.x) < half);
  if (!own) return undefined;
  const edge = way * (own.b.z - z) + own.deep;
  if (edge > SPEAKER_AT) return undefined;
  const out = Math.max(SPEAKER_AT, edge + SPEAKER_RADIUS + 0.6);
  const taken = sides.some(
    ({ b, half, deep }) =>
      Math.abs(b.x - x) < half + SPEAKER_RADIUS && Math.abs(b.z - (z + way * out)) < deep + SPEAKER_RADIUS,
  );
  return taken ? undefined : out;
}

export function ampObstacles(def: AmpDef, pins: readonly THREE.Vector3[], facing?: number): Obstacle[] {
  const c = centroid(pins);
  const way = deskWay(def, pins);
  const across = (from: number, to: number): [number, number] => {
    const [a, b] = [c.z + way * from, c.z + way * to];
    return a < b ? [a, b] : [b, a];
  };
  const { out, y } = speakerAt(facing);
  const r = SPEAKER_RADIUS;
  const [bottom, top] = [H + y, H + y + SPEAKER_TOP + 0.5];
  return [
    boxObstacle(c.x - WIDTH / 2, c.x + WIDTH / 2, ...across(-INSET, REACH), H + PCB_TOP + 1.4, H + SPACER),
    boxObstacle(
      c.x - TERMINAL.x / 2,
      c.x + TERMINAL.x / 2,
      ...across(REACH - TERMINAL.z, REACH),
      H + PCB_TOP + TERMINAL.y + 0.2,
      H + SPACER,
    ),
    boxObstacle(c.x - r, c.x + r, ...across(out - r, out + r), top, bottom),
    boxObstacle(c.x - (PINS / 2) * PITCH, c.x + (PINS / 2) * PITCH, c.z - 1.25, c.z + 1.25, H + SPACER),
  ];
}
