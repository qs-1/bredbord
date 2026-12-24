// Where a part's legs go when it's placed with the pointer over a hole, and whether it fits there.

import * as THREE from 'three';
import { BOARD_HEIGHT as H, PITCH, specOf, type BoardSpec, type Hole } from '../../engine/breadboard';
import { sameHole, type HoleRef, type Id } from '../../engine/circuit';
import { dipFootprint, dipPinHoles, type PartDef, LEAD_BENDS } from '../../engine/parts';
import { facingOf } from '../../view/facing';
import type { HoleHit } from '../scene-sync';
import type { Fit } from './fit';

export interface Placement {
  pins: HoleRef[];
  world: THREE.Vector3[];
  valid: boolean;
  reason?: string;
  facing?: number;
}

/** How the part being placed is turned, and an LED or capacitor's first leg when its legs are being dragged apart. */
export interface Orientation {
  /** Flipped end for end (chips, buttons, rows of legs). */
  flipped: boolean;
  /** Which way two-legged parts point: an index into LEG_DIRECTIONS. */
  direction: number;
  spanFrom: HoleHit | null;
}

/** Columns and rows from a two-legged part's first leg to its second, a quarter turn apart. */
export const LEG_DIRECTIONS: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
/** Holes from a resistor's or diode's first leg to its second when it's dropped in: four holes end to end, or as many as it needs to lie down. */
const axialSpan = (def: PartDef): number =>
  def.kind === 'resistor' ? Math.ceil((def.length + LEAD_BENDS) / PITCH - 0.01) : 3;
/** A power module's pins in the end holes of the rails: hole 1 on the left, the last (50 on a BB830, 25 on a half board) on the right; on a turned board the other way round. */
function powerPins(spec: BoardSpec, side: 'left' | 'right'): string[] {
  const last = spec.holes.filter((x) => x.rail === 'T+').length;
  const n = (side === 'left') !== !!spec.turned ? 1 : last;
  return ['T+', 'T-', 'B+', 'B-'].map((rail) => `${rail}${n}`);
}

/** Parts with two legs on wire leads: dragging a leg stretches them. */
export const twoLegged = (def: PartDef | null | undefined): boolean =>
  def?.kind === 'resistor' || def?.kind === 'diode';
/** Parts that drop in with their legs side by side, or can be dragged out to bend them further apart. */
export const bendable = (def: PartDef | null | undefined): boolean =>
  def?.kind === 'led' || def?.kind === 'capacitor' || def?.kind === 'inductor';
/** Parts that sit across the centre channel and have to keep their rows when moved. */
export const straddles = (def: PartDef | null | undefined): boolean =>
  !!def && (!!dipFootprint(def) || def.kind === 'button');
/** Parts the R key flips end for end rather than turns. */
export const flips = (def: PartDef): boolean =>
  !!dipFootprint(def) ||
  def.kind === 'pot' ||
  def.kind === 'slide' ||
  def.kind === 'transistor' ||
  def.kind === 'network' ||
  def.kind === 'lcd' ||
  def.kind === 'tft' ||
  def.kind === 'amp' ||
  def.kind === 'module';

/** Points in a row with gaps (legs off the board), the gaps filled in by carrying the row on; `step` along x if only one is known. */
function inLine(points: readonly (THREE.Vector3 | undefined)[], step: number): THREE.Vector3[] {
  const known = points.flatMap((p, i) => (p ? [i] : []));
  if (!known.length) return [];
  const i0 = known[0];
  const i1 = known[1];
  const d =
    i1 === undefined
      ? new THREE.Vector3(step, 0, 0)
      : points[i1]!.clone()
          .sub(points[i0]!)
          .divideScalar(i1 - i0);
  return points.map((p, i) => p ?? points[i0]!.clone().addScaledVector(d, i - i0));
}

/**
 * Where a part would go with the pointer over `hit`, and whether it fits. `ignore` is a part being
 * moved; `value` its size or value, which sets how big its body is (an LED's 3 or 5 mm).
 */
export function placementFor(
  fit: Fit,
  def: PartDef,
  hit: HoleHit,
  o: Orientation,
  ignore?: Id,
  value?: number,
): Placement | null {
  let h = hit;
  const spec = specOf(h.board);
  // To the right and to the front on the desk is back along the columns and rows of a board that's turned.
  const way = spec.turned ? -1 : 1;
  const flipped = o.flipped !== !!spec.turned;
  const at = (hole: Hole): THREE.Vector3 => new THREE.Vector3(h.board.x + hole.x, H, h.board.z + hole.z);
  let holes: (Hole | undefined)[];
  let facing: number | undefined;
  let reason: string | undefined;
  /** Columns from each leg to the next. */
  let step = 1;

  // Chips and buttons over a power rail are shown red at the nearest column, so it's clear they won't go there.
  if (straddles(def) && h.hole.kind !== 'terminal') {
    const e = spec.hole('e1');
    const near = e && spec.nearestHole(h.hole.x, e.z, 2 * PITCH);
    if (!near) return null;
    h = { ...h, hole: near };
    reason = 'It has to go across the centre channel';
  }
  const footprint = dipFootprint(def);
  if (footprint) {
    const n = footprint.pins / 2;
    const start = Math.max(
      0,
      Math.min(spec.columns - n, h.hole.col - (spec.turned ? Math.ceil : Math.floor)((n - 1) / 2)),
    );
    holes = dipPinHoles(footprint, start, flipped).map((p) => spec.hole(`${p.row}${p.col + 1}`));
  } else {
    switch (def.kind) {
      case 'button': {
        const c = Math.max(0, Math.min(spec.columns - 3, spec.turned ? h.hole.col - 2 : h.hole.col)) + 1;
        const [e1, e2, f1, f2] = [`e${c}`, `e${c + 2}`, `f${c}`, `f${c + 2}`].map((n) => spec.hole(n)!);
        // Like a real 6 mm switch across the channel: the legs facing each other over it are always
        // joined, so pressing joins column to column (see `buttonPairs`). It only goes in this one way.
        holes = [e1, f1, e2, f2];
        break;
      }
      case 'power':
        // The end nearer the pointer.
        facing = h.hole.x < 0 ? -1 : 1;
        holes = powerPins(spec, facing < 0 ? 'left' : 'right').map((n) => spec.hole(n));
        break;
      case 'pot':
      case 'slide':
      case 'transistor': {
        const row = [-1, 0, 1].map((d) => spec.holeAt(h.hole.col + way * d, h.hole.row));
        holes = o.flipped ? row.reverse() : row;
        if (holes.some((x) => !x)) reason = 'No room for its three legs there';
        break;
      }
      case 'network': {
        // Pin 1 (the dot) where you click, the rest along the row.
        const row = Array.from({ length: def.pins }, (_, i) => spec.holeAt(h.hole.col + way * i, h.hole.row));
        holes = o.flipped ? row.reverse() : row;
        if (holes.some((x) => !x)) reason = 'No room for its nine legs in a row there';
        break;
      }
      case 'lcd':
      case 'tft':
      case 'amp':
      case 'module': {
        // Its pins along the row, pin 1 where you click; flipped, pin 1 is at the right and the screen faces away.
        const n = def.pinNames.length;
        step = (def.kind === 'module' && def.apart) || 1;
        // A battery goes straight onto a power rail, + to + and − to −.
        const { rail } = h.hole;
        if (rail && def.kind === 'module' && def.rails) {
          const n = h.hole.name.slice(2);
          holes = ['+', '-'].map((row) => spec.hole(`${rail[0]}${row}${n}`));
          break;
        }
        const row = Array.from({ length: n }, (_, i) =>
          spec.holeAt(h.hole.col + way * step * (o.flipped ? n - 1 - i : i), h.hole.row),
        );
        holes = row;
        if (holes.some((x) => !x)) reason = `No room for its ${n} pins in a row there`;
        break;
      }
      case 'led':
      case 'capacitor':
      case 'inductor': {
        const from = o.spanFrom;
        if (from) {
          // Dragged out: legs bent from the first hole to this one.
          if (sameHole(from.ref, h.ref)) return null;
          reason =
            fit.holesReason([from.ref, h.ref], ignore) ?? fit.bodyReason(def, [from.world, h.world], ignore, value);
          return { pins: [from.ref, h.ref], world: [from.world, h.world], valid: !reason, reason };
        }
        const [dc, dr] = LEG_DIRECTIONS[o.direction];
        const other = spec.holeAt(h.hole.col + way * dc, h.hole.row + way * dr);
        const world = [at(h.hole), at(h.hole).add(new THREE.Vector3(dc * PITCH, 0, dr * PITCH))];
        if (!other) return { pins: [], world, valid: false, reason: 'No hole for the other leg there' };
        holes = [h.hole, other];
        break;
      }
      case 'resistor':
      case 'diode': {
        // Drag a leg afterwards to stretch it.
        const [dc, dr] = LEG_DIRECTIONS[o.direction];
        const span = axialSpan(def);
        const other = spec.holeAt(h.hole.col + way * dc * span, h.hole.row + way * dr * span);
        const world = [at(h.hole), at(h.hole).add(new THREE.Vector3(dc * span * PITCH, 0, dr * span * PITCH))];
        if (!other) return { pins: [], world, valid: false, reason: 'No hole for the other leg there' };
        holes = [h.hole, other];
        break;
      }
      default:
        return null;
    }
  }
  const found = holes.filter((x): x is Hole => !!x);
  if (found.length !== holes.length) {
    // Legs off the end of the board: still shown, red, carried on in line.
    const world = inLine(
      holes.map((x) => x && at(x)),
      (o.flipped ? -PITCH : PITCH) * step,
    );
    facing ??= facingOf(def, [], world, fit.store.doc.boards);
    return { pins: [], world, valid: false, reason: reason ?? "That doesn't fit there", facing };
  }
  const pins = found.map((hole) => ({ board: h.board.id, hole: hole.name }));
  facing ??= facingOf(def, pins, found.map(at), fit.store.doc.boards);
  reason ??= fit.holesReason(pins, ignore);
  reason ??= fit.bodyReason(def, found.map(at), ignore, value, pins);
  return { pins, world: found.map(at), valid: !reason, reason, facing };
}
