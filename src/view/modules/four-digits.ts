// Four 0.56" digits in one body, as the 5461AS: 50.3 × 19 × 8 mm, across the centre channel on two rows of six pins in
// the middle of it.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { DIGITS } from '../../engine/sim/modules/digits';
import { flatHaloMaterial } from '../glow';
import type { SpillLight } from '../grounding';
import { epoxyMaterial, LED_HEX, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries } from '../solids';
import { digitBars, lampShapes, litLamps, roundLamp, type Outline } from './digits';
import { pinX, plain, type Live, type ModuleModel } from './kit';

/** Its body, which stands on its two ends: the middle is cut away `foot` up, where the pins come out. */
const BODY = { length: 50.3, width: 19, top: 8, foot: 1, end: 2 };
const ROW = 3 * PITCH;
const PINS = 6;
/** Its digits, from middle to middle, and where the point is from the middle of its digit. */
const PITCHES = 12.7;
const DIGIT = { width: 6.75, height: 12.85, bar: 1.35, gap: 0.2, lean: Math.tan((8 * Math.PI) / 180) };
const POINT = { x: 5, y: 6.35, r: 0.75 };
const SEGMENTS = 8;

const digitX = (i: number): number => (i - (DIGITS - 1) / 2) * PITCHES;

/** What can light, digit by digit, each a to g and then the point, as its LEDs go. */
const lamps = (): Outline[] =>
  Array.from({ length: DIGITS }, (_, i) => [
    ...digitBars(DIGIT, digitX(i)),
    roundLamp(digitX(i) + POINT.x, POINT.y, POINT.r),
  ]).flat();

const WHITE = new THREE.Color(0xffffff);

function lit(): Live {
  const top = BODY.top + 0.06;
  const shine = litLamps(lamps(), new THREE.Vector3(0, top, 0));
  const plane = new THREE.PlaneGeometry(1, 1);
  const halo = new THREE.InstancedMesh(plane, flatHaloMaterial, DIGITS);
  halo.frustumCulled = false;
  halo.renderOrder = 7;
  const [red, tint] = [new THREE.Color(LED_HEX.red), new THREE.Color(0)];
  const place = new THREE.Matrix4();
  for (let i = 0; i < DIGITS; i++) {
    halo.setMatrixAt(i, place.makeScale(26, 26, 26).setPosition(digitX(i), top + 0.5, 0));
    halo.setColorAt(i, tint);
  }
  const object = new THREE.Group().add(shine.mesh, halo);
  object.visible = false;
  const shown = new Array<number>(DIGITS * SEGMENTS).fill(0);
  /** How much light each digit gives, 0 to 1. */
  const gives = new Array<number>(DIGITS).fill(0);
  return {
    object,
    update({ lights }) {
      let changed = false;
      for (let i = 0; i < shown.length; i++) {
        // In steps too small to see, so it isn't drawn again for less.
        const level = Math.round((lights[i]?.brightness ?? 0) * 32) / 32;
        if (level === shown[i]) continue;
        shown[i] = level;
        changed = true;
        tint
          .copy(red)
          .multiplyScalar(0.55 + 0.6 * level)
          .lerp(WHITE, 0.07 * level);
        shine.set(i, level > 0 ? tint : null);
      }
      if (!changed) return false;
      shine.changed();
      for (let d = 0; d < DIGITS; d++) {
        gives[d] = shown.slice(d * SEGMENTS, (d + 1) * SEGMENTS).reduce((sum, level) => sum + level, 0) / SEGMENTS;
        halo.setColorAt(d, tint.copy(red).multiplyScalar(0.4 * gives[d]));
      }
      halo.instanceColor!.needsUpdate = true;
      object.visible = gives.some((much) => much > 0);
      return true;
    },
    lights: () =>
      gives.flatMap((much, i): SpillLight[] =>
        much
          ? [
              {
                at: new THREE.Vector3(digitX(i), top + 3, 0),
                color: red.clone().multiplyScalar(0.7 * much),
                reach: 80,
                clear: 10,
              },
            ]
          : [],
      ),
    dispose() {
      shine.dispose();
      plane.dispose();
      halo.dispose();
    },
  };
}

export const FOUR_DIGITS: ModuleModel = {
  shapes: [
    {
      name: 'legs',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          Array.from({ length: PINS }, (_, i) => pinX(i, PINS)).flatMap((x) =>
            [1, -1].map((side) =>
              block(0.51, HOLE_DEPTH + BODY.foot + 0.2, 0.3, x, (BODY.foot + 0.2 - HOLE_DEPTH) / 2, side * ROW),
            ),
          ),
        )!,
    },
    {
      name: 'body',
      material: epoxyMaterial,
      geometry: () => block(BODY.length, BODY.top - BODY.foot, BODY.width, 0, (BODY.top + BODY.foot) / 2, 0, 0.3),
    },
    {
      name: 'ends',
      material: epoxyMaterial,
      geometry: () =>
        mergeGeometries(
          [1, -1].map((side) =>
            block(
              BODY.end,
              BODY.foot + 0.2,
              BODY.width,
              side * (BODY.length - BODY.end) * 0.5,
              (BODY.foot + 0.2) / 2,
              0,
            ),
          ),
        )!,
    },
    {
      name: 'face',
      material: plain(0x1b1b1d, 0.3),
      geometry: () =>
        new THREE.PlaneGeometry(BODY.length - 0.6, BODY.width - 0.6)
          .rotateX(-Math.PI / 2)
          .translate(0, BODY.top + 0.01, 0),
    },
    {
      name: 'segments',
      // Dull, well below the lit ones.
      material: plain(0x5f5d59, 0.85),
      geometry: () => lampShapes(lamps()).translate(0, BODY.top + 0.03, 0),
    },
  ],
  rooms: [
    {
      x0: -BODY.length / 2,
      x1: BODY.length / 2,
      z0: -BODY.width / 2,
      z1: BODY.width / 2,
      top: BODY.top,
    },
  ],
  live: lit,
};
