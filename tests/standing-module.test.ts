// The clock board stands on its end in the breadboard, its coin cell out over the holes behind it: what's free round
// it, and which side of it its pins' names go.

import * as THREE from 'three';
import { expect, it } from 'vitest';
import { pinTags } from '../src/app/tools/describe';
import { BOARD_HEIGHT } from '../src/engine/breadboard';
import { createDoc } from '../src/engine/circuit';
import { PARTS } from '../src/engine/parts';
import { coveredHoles } from '../src/view/covered';
import { h } from './helpers/bench';

const holes = (row: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${row}${30 + i}`);

it('leaves the holes in front of it and under its coin cell free, but not those under its edge', () => {
  const doc = createDoc();
  doc.parts.push({ id: 'clock', def: 'sensor-ds3231', pins: holes('e', 6).map(h) });
  const covered = coveredHoles(doc);
  const taken = (hole: string): boolean => covered.has(`b1:${hole}`);
  expect([...covered.values()]).toContain('clock');
  expect(['d30', 'd33', 'd35'].filter(taken)).toEqual(['d30', 'd33', 'd35']);
  expect(['b30', 'b33', 'c32', 'f32'].filter(taken)).toEqual([]);
});

it('has its pins named on the open side, as one that lies flat has', () => {
  const at = (n: number): THREE.Vector3[] =>
    Array.from({ length: n }, (_, i) => new THREE.Vector3(i * 2.54, BOARD_HEIGHT, 0));
  // Standing up, in front of it; reaching out over the board to the front, behind it.
  expect(pinTags(PARTS['sensor-ds3231'], at(6)).every((tag) => tag.world.z > 1.4)).toBe(true);
  expect(pinTags(PARTS['sensor-mpu6050'], at(8)).every((tag) => tag.world.z < -1.4)).toBe(true);
});
