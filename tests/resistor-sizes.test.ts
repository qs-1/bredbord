import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BOARD_HEIGHT as H, PITCH } from '../src/engine/breadboard';
import { formatWatts, LEAD_BENDS, PARTS, RESISTOR_SIZES, type ResistorDef } from '../src/engine/parts';
import { partObstacles, partPieces } from '../src/view/components';
import { Bench } from './helpers/bench';
import { usePage } from './helpers/page';

usePage();

const pinsApart = (holes: number): THREE.Vector3[] => [
  new THREE.Vector3(0, H, 0),
  new THREE.Vector3(holes * PITCH, H, 0),
];
const size = (id: string): ResistorDef => PARTS[id] as ResistorDef;

describe("a resistor's size", () => {
  it('comes in five, the usual one first', () => {
    expect(RESISTOR_SIZES.map((d) => [d.id, formatWatts(d.watts)])).toEqual([
      ['resistor', '¼ W'],
      ['resistor-half', '½ W'],
      ['resistor-1w', '1 W'],
      ['resistor-2w', '2 W'],
      ['resistor-5w', '5 W'],
    ]);
  });

  it('says how much heat it stands before it’s too hot', () => {
    // 5 V across 15 Ω is 1.67 W: more than twice what the first two are made for.
    for (const [id, hot] of [
      ['resistor', true],
      ['resistor-half', true],
      ['resistor-1w', false],
      ['resistor-5w', false],
    ] as const) {
      const b = new Bench().part('r', id, ['T+10', 'T-10'], { value: 15 });
      b.run();
      b.sim.snapshot();
      b.sim.advance(2);
      const said = b.sim.snapshot().problems.map((p) => p.message);
      expect(said, id).toEqual(hot ? [`Too hot: 1.7 W in a resistor made for ${formatWatts(size(id).watts)}.`] : []);
    }
  });

  it('lies down where its legs are far enough apart, and stands where they aren’t', () => {
    for (const def of RESISTOR_SIZES) {
      const lying = Math.ceil((def.length + LEAD_BENDS) / PITCH - 0.01);
      const tall = (holes: number): number => {
        const box = new THREE.Box3();
        for (const { geometry, matrix } of partPieces(def, pinsApart(holes), { value: 470 })) {
          geometry.computeBoundingBox();
          box.union(geometry.boundingBox!.clone().applyMatrix4(matrix));
        }
        return box.max.y - H;
      };
      expect(tall(lying), def.id).toBeLessThan(2 * def.radius + 0.6);
      expect(tall(lying - 1), def.id).toBeGreaterThan(def.length);
    }
  });

  it('takes up the room its body does', () => {
    for (const def of RESISTOR_SIZES)
      for (const holes of [2, 12]) {
        const pins = pinsApart(holes);
        const solid = partObstacles(def, pins, { value: 470 });
        const at = new THREE.Vector3();
        for (const { geometry, matrix, key } of partPieces(def, pins, { value: 470 })) {
          if (key.includes('leads')) continue;
          const p = geometry.attributes.position;
          for (let i = 0; i < p.count; i++) {
            at.fromBufferAttribute(p, i).applyMatrix4(matrix);
            const over = Math.min(...solid.map((o) => Math.max(o.distance(at.x, at.z), at.y - o.top)));
            // Its room is rounded off at the ends, where a round body has corners.
            expect(over, `${def.id} ${holes} holes apart`).toBeLessThan(def.watts < 5 ? 0.35 * def.radius : 0.05);
          }
        }
      }
  });

  it('is a wire like any other to the circuit', () => {
    const b = new Bench()
      .part('r1', 'resistor-5w', ['T+10', 'a10'], { value: 1000 })
      .part('r2', 'resistor-half', ['b10', 'T-10'], { value: 1000 });
    b.run();
    expect(b.v('a10')).toBeCloseTo(2.5, 6);
  });
});
