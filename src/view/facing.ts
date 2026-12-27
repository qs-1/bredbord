// Which way a part points that reaches off its board: a power module, at one end of it, and a module that lies on
// the desk beside it (`ModuleDef.beside`), past the edge its pins are nearer to.

import type * as THREE from 'three';
import { specOf } from '../engine/breadboard';
import type { BoardDoc, HoleRef } from '../engine/circuit';
import type { PartDef } from '../engine/parts';
import { speakerOnDesk } from './amp';
import { lookOf } from './modules';

/**
 * For a power module, -1 at the left end of its board as it lies on the desk, 1 at the right. For one beside the
 * board, how far that way it is from its pins to where the boards end, mm: positive towards you. For an I2S amplifier
 * whose speaker lies on the desk, how far out that is. Undefined for all others.
 */
export function facingOf(
  def: PartDef,
  pins: readonly HoleRef[],
  at: readonly THREE.Vector3[],
  boards: readonly BoardDoc[],
): number | undefined {
  if (def.kind === 'power') {
    // The first rail holes are at the left, unless the board is turned.
    const left = pins[0]?.hole === 'T+1';
    return left !== !!boards.find((b) => b.id === pins[0]?.board)?.turned ? -1 : 1;
  }
  if (def.kind === 'amp') return speakerOnDesk(def, pins, at, boards);
  if (def.kind !== 'module' || !def.beside || !at.length) return undefined;
  const sides = boards.map((b) => {
    const { length, width } = specOf(b);
    return { id: b.id, x: b.x, z: b.z, half: length / 2, deep: width / 2 };
  });
  const x = at.reduce((sum, p) => sum + p.x, 0) / at.length;
  const z = at.reduce((sum, p) => sum + p.z, 0) / at.length;
  // With legs still off the end of the board there are no holes to go by yet, only where they'd be.
  const own =
    sides.find((b) => b.id === pins[0]?.board) ??
    sides.find((b) => Math.abs(z - b.z) < b.deep && at.some((p) => Math.abs(p.x - b.x) < b.half));
  if (!own) return undefined;
  const way = z < own.z ? -1 : 1;
  const { rooms } = lookOf(def, way);
  const [x0, x1] = [Math.min(...rooms.map((r) => r.x0)), Math.max(...rooms.map((r) => r.x1))];
  const deep = Math.max(...rooms.map((r) => r.z1));
  let edge = own.z + way * own.deep;
  // Where more boards lie in the way, it's past those too.
  for (;;) {
    const next = sides.find(
      (b) =>
        Math.max(way * x0, way * x1) + x > b.x - b.half &&
        Math.min(way * x0, way * x1) + x < b.x + b.half &&
        way * (b.z - edge) + b.deep > 0.01 &&
        way * (b.z - edge) - b.deep < deep,
    );
    if (!next) return edge - z;
    edge = next.z + way * next.deep;
  }
}
