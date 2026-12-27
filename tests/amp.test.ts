import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { pinTags } from '../src/app/tools/describe';
import { BOARD_HEIGHT as H, specOf } from '../src/engine/breadboard';
import type { BoardDoc, HoleRef } from '../src/engine/circuit';
import { PARTS } from '../src/engine/parts';
import { partObstacles } from '../src/view/components';
import { facingOf } from '../src/view/facing';

const BOARD: BoardDoc = { id: 'b1', type: 'bb830', x: 0, z: 0 };

/** An amplifier with LRC in the first of the holes named, and what room it takes there. */
function put(id: string, row: string, columns: readonly number[], boards: BoardDoc[] = [BOARD]) {
  const def = PARTS[id];
  const holes: HoleRef[] = columns.map((n) => ({ board: 'b1', hole: `${row}${n}` }));
  const at = holes.map(({ hole }) => {
    const { x, z } = specOf(BOARD).hole(hole)!;
    return new THREE.Vector3(x, H, z);
  });
  const facing = facingOf(def, holes, at, boards);
  const [board, , speaker] = partObstacles(def, at, { facing });
  return { pins: at[0].z, facing, board, speaker, tag: pinTags(def, at)[0].out! };
}
const UP = [10, 11, 12, 13, 14, 15, 16];
const DOWN = [...UP].reverse();

describe('the I2S amplifier', () => {
  it('has its board on the side a real one has: away from you with LRC at the left', () => {
    const { pins, board, tag } = put('amp-max98357', 'a', UP);
    expect(board.minZ).toBeCloseTo(pins - 16.51, 1);
    expect(board.maxZ).toBeCloseTo(pins + 2.54, 1);
    // The names of its pins stand clear of it.
    expect(tag.z).toBeGreaterThan(0);
    expect(put('amp-max98357', 'j', DOWN).board.maxZ).toBeGreaterThan(put('amp-max98357', 'j', DOWN).pins + 16);
  });

  it('stays where it was in a circuit from before that was put right', () => {
    const { pins, board, tag } = put('i2s-amp', 'j', UP);
    expect(board.maxZ).toBeCloseTo(pins + 16.51, 1);
    expect(tag.z).toBeLessThan(0);
  });

  it('has its speaker on the desk past the breadboard, or on the breadboard if it does not reach over the edge', () => {
    const deep = specOf(BOARD).width / 2;
    const off = put('amp-max98357', 'a', UP);
    expect(off.speaker.bottom).toBeCloseTo(0, 5);
    expect(off.speaker.maxZ).toBeLessThan(-deep);
    const middle = put('amp-max98357', 'e', UP);
    expect(middle.speaker.maxZ).toBeLessThan(-deep);
    const on = put('amp-max98357', 'j', UP);
    expect(on.facing).toBeUndefined();
    expect(on.speaker.bottom).toBeGreaterThan(H);
    // With another board where it would lie, it stays up on that.
    const next = { ...BOARD, id: 'b2', z: -2 * deep };
    expect(put('amp-max98357', 'a', UP, [BOARD, next]).speaker.bottom).toBeGreaterThan(H);
  });
});
