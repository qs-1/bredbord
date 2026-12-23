// The clock board stands on its end in the breadboard, its coin cell out over the holes behind it: what's free round
// it, and which side of it its pins' names go.

import * as THREE from 'three';
import { expect, it } from 'vitest';
import { pinTags } from '../src/app/tools/describe';
import { BOARD_HEIGHT, boardSpec } from '../src/engine/breadboard';
import { createDoc } from '../src/engine/circuit';
import { NANO_PIN_NAMES, PARTS } from '../src/engine/parts';
import { partObstacles } from '../src/view/components';
import { coveredHoles } from '../src/view/covered';
import { Router, WIRE_RADIUS } from '../src/view/routing';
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

it('lets wires in under what stands or reaches out over the holes, one lying over another', () => {
  const at = (hole: string): THREE.Vector3 => {
    const { x, z } = boardSpec('bb830').hole(hole)!;
    return new THREE.Vector3(x, BOARD_HEIGHT, z);
  };
  for (const id of ['sensor-hcsr04', 'sensor-pir', 'sensor-dht22', 'sensor-dht11']) {
    const def = PARTS[id];
    const n = 'pinNames' in def ? def.pinNames.length : 0;
    const pins = Array.from({ length: n }, (_, i) => `a${28 + i}`);
    const to = pins.map((hole) => `c${hole.slice(1)}`);
    const doc = createDoc();
    doc.parts.push({ id: 'p', def: id, pins: pins.map(h) });
    const covered = coveredHoles(doc);
    expect(to.filter((hole) => covered.has(`b1:${hole}`))).toEqual([]);
    // From the left, from in front, and from the rail behind it.
    for (const from of [
      ['a20', 'a19', 'a18', 'a17'],
      ['j20', 'j19', 'j18', 'j17'],
      ['T+42', 'T+43', 'T+44', 'T+45'],
    ]) {
      const wires = to.map((hole, i) => ({ path: [at(from[i]), at(hole)] }));
      const routes = new Router().route(wires, partObstacles(def, pins.map(at)));
      const highest = Math.max(...routes.flatMap((route) => [...route.heights])) - BOARD_HEIGHT;
      expect(highest, `${id} from ${from[0]}`).toBeLessThan(3.5);
    }
  }
});

it('brings a wire that has just crossed the Nano down again in time to go under a sensor', () => {
  const { hole } = boardSpec('bb830');
  const at = (name: string): THREE.Vector3 => new THREE.Vector3(hole(name)!.x, BOARD_HEIGHT, hole(name)!.z);
  const nano = partObstacles(
    PARTS.nano,
    NANO_PIN_NAMES.map((_, i) => at(i < 15 ? `h${i + 1}` : `d${30 - i}`)),
  );
  let overNano = 0;
  for (const [id, pins] of [
    ['sensor-hcsr04', ['e26', 'e27', 'e28', 'e29']],
    ['sensor-hcsr04', ['e28', 'e29', 'e30', 'e31']],
    ['sensor-pir', ['e26', 'e27', 'e28']],
  ] as const) {
    const solids = [...nano, ...partObstacles(PARTS[id], pins.map(at))];
    for (const from of ['j8', 'j13', 'i14', 'a8', 'T+8'])
      for (const row of ['a', 'b', 'c', 'd']) {
        const to = `${row}${pins[1].slice(1)}`;
        const [{ plan, heights }] = new Router().route([{ path: [at(from), at(to)] }], solids);
        overNano = Math.max(overNano, ...heights);
        heights.forEach((height, i) => {
          if (plan.x[i] > at('a19').x)
            expect(height - BOARD_HEIGHT, `${id} at ${pins[0]}, ${from} to ${to}`).toBeLessThan(9);
          // Its ends come up out of holes right beside things.
          if (i < 4 || i > heights.length - 5) return;
          for (const o of solids)
            if (!o.post && o.distance(plan.x[i], plan.z[i]) === 0)
              expect(height - WIRE_RADIUS > o.top - 0.01 || height + WIRE_RADIUS < o.bottom + 0.01).toBe(true);
        });
      }
  }
  expect(overNano - BOARD_HEIGHT).toBeGreaterThan(8);
});
