// A 130-size DC motor lying on its flat side beside the board: a pressed steel can, a white end cap with the two leads
// soldered under it, and a little fan on its shaft.

import * as THREE from 'three';
import type { Motor } from '../../engine/sim/modules/motor';
import { grounded } from '../grounding';
import { tinMaterial, WIRE_HEX } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries, moulded, turned } from '../solids';
import {
  leadPath,
  pinX,
  plain,
  turnedLive,
  turnedRooms,
  turnedShapes,
  wires,
  type At,
  type Lie,
  type ModuleModel,
  type Shape,
} from './kit';

/** The can: half across its round sides and its flat ones, and where it starts and ends, away from the board. */
const CAN = { round: 10.05, flat: 7.55, back: 17.6, front: 37.9 };
/** How high the shaft is, the motor lying on a flat side. */
const AXIS = CAN.flat;
const CAP = { back: 13, boss: 10.9 };
const SHAFT = { radius: 1, end: 48.2 };
const FAN = { hub: 2, reach: 7.05, back: 42.2, deep: 4.6, blades: 4 };
/** The tabs the leads are soldered to, at the cap's lower corners. */
const TAB = { x: 7.7, y: 1.1, z: 15.4 };

const STEEL = plain(0xaeb3b8, 0.42, 0.88, 'foot');
const NYLON = plain(0xeeeade, 0.45, 0, 'foot');
const COPPER = plain(0xd08a56, 0.35, 0.9, 'foot');

/** Up is along the shaft while a round part is made; this lays it down, its back towards the board. */
const lay = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateX(Math.PI / 2).translate(0, AXIS, 0);

/** The can's outline: round, with two flat sides running smoothly into it. */
const outline =
  (round: number, flat: number) =>
  (inset: number): THREE.Vector2[] =>
    Array.from({ length: 56 }, (_, i) => {
      const a = ((i + 0.5) / 56) * Math.PI * 2;
      const r = ((round - inset) ** -16 + ((flat - inset) / Math.abs(Math.sin(a))) ** -16) ** (-1 / 16);
      return new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));
    });

/** A blade of the fan, from its hub out along +x, twisted as they are. */
function blade(): THREE.BufferGeometry {
  const at: number[] = [];
  const index: number[] = [];
  // How far out, half its width there, and how much it's turned to the wind.
  const steps = [
    [FAN.hub - 0.3, 1.25, 0.95],
    [3.2, 2.1, 0.8],
    [4.8, 2.7, 0.65],
    [6.3, 2.6, 0.55],
    [6.85, 1.9, 0.52],
    [FAN.reach, 1.1, 0.5],
  ];
  steps.forEach(([r, half, pitch], i) => {
    for (let k = 0; k <= 4; k++) {
      const across = (k / 2 - 1) * half;
      const a = (across * Math.cos(pitch)) / r;
      at.push(r * Math.cos(a), r * Math.sin(a), across * Math.sin(pitch));
      if (!i || !k) continue;
      const n = i * 5 + k;
      index.push(n, n - 1, n - 5, n - 1, n - 6, n - 5);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Turns a second under which its blades can be followed, and over which they're only a blur. */
const CLEAR = 1.5;
const BLURRED = 9;
/** The most it's drawn turned from one picture to the next: more, and with four blades it would seem to stop or turn back. */
const MOST = 0.055;

/** The two leads from their holes, by `places` on their way to the tab on the right (or, turned over, on the left). */
function leads(lie: Lie, places: readonly At[], far = false): Shape[] {
  const at = [0, 1].map((i) => pinX(lie.crossed ? 1 - i : i, 2));
  return [
    wires('leads-wires', () =>
      at.map((x, i) => {
        const side = (i === 1) !== far ? 1 : -1;
        return {
          color: i ? WIRE_HEX.black : WIRE_HEX.red,
          radius: 0.7,
          // One goes over the other where they cross.
          path: leadPath(
            lie,
            [x, 1.3, 0],
            places.map(([px, py, pz]) => [side * px, py, pz]),
            i ? 0 : 2,
          ),
        };
      }),
    ),
    {
      name: 'leads-ends',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          at.map((x) =>
            new THREE.CylinderGeometry(0.36, 0.36, HOLE_DEPTH + 1.5, 8).translate(x, (1.5 - HOLE_DEPTH) / 2, 0),
          ),
        )!,
    },
  ];
}
const LEAD_ROOMS = [{ x0: -1.9, x1: 1.9, z0: -0.7, z1: 0.7, top: 4 }];

const NEAR: ModuleModel = {
  shapes: [
    {
      name: 'can',
      material: STEEL,
      geometry: () =>
        mergeGeometries([
          lay(
            moulded(outline(CAN.round, CAN.flat), [
              [CAN.back, 0],
              [CAN.front - 1.3, 0],
              [CAN.front - 0.75, 0.18],
              [CAN.front - 0.3, 0.6],
              [CAN.front, 1.4],
            ]),
          ),
          lay(
            turned(
              [
                [3.1, CAN.front - 0.1],
                [3.1, CAN.front + 1.3],
                [2.8, CAN.front + 1.6],
                [2.2, CAN.front + 1.6],
                [2.2, CAN.front + 0.9],
              ],
              28,
            )
              .deleteAttribute('uv')
              .toNonIndexed(),
          ),
          // The lips pressed in over the magnets, on the flat side that's up.
          ...[-1, 1].map((side) =>
            block(1, 0.5, 4, side * 2.9, 2 * AXIS + 0.02, 26.2)
              .toNonIndexed()
              .deleteAttribute('uv'),
          ),
          // The can bent over the cap to hold it on.
          ...[-1, 1].map((side) =>
            block(0.5, 3.2, 3, side * (CAN.round - 0.28), AXIS, CAN.back - 0.9)
              .toNonIndexed()
              .deleteAttribute('uv'),
          ),
        ])!,
    },
    {
      name: 'dark',
      material: plain(0x232427, 0.6, 0, 'foot'),
      geometry: () =>
        mergeGeometries([
          ...[-1, 1].map((side) => block(0.8, 0.06, 4, side * 3.8, 2 * AXIS, 26.2)),
          lay(new THREE.CircleGeometry(2.25, 24).rotateX(-Math.PI / 2).translate(0, CAN.front + 1, 0)),
        ])!,
    },
    {
      name: 'cap',
      material: NYLON,
      geometry: () =>
        mergeGeometries([
          lay(
            moulded(outline(CAN.round - 0.15, CAN.flat - 0.15), [
              [CAP.back, 1.1],
              [CAP.back + 0.35, 0.45],
              [CAP.back + 1.1, 0],
              [CAN.back + 0.1, 0],
            ]),
          ),
          lay(
            turned(
              [
                [0, CAP.boss],
                [4.4, CAP.boss],
                [4.9, CAP.boss + 0.4],
                [4.9, CAP.back + 0.1],
              ],
              32,
            )
              .deleteAttribute('uv')
              .toNonIndexed(),
          ),
        ])!,
    },
    {
      name: 'shaft',
      material: plain(0xcfd2d7, 0.2, 1, 'foot'),
      geometry: () => {
        const from = CAP.boss - 0.9;
        const { radius, end } = SHAFT;
        return lay(
          turned(
            [
              [0, from],
              [radius - 0.15, from],
              [radius, from + 0.2],
              [radius, end - 0.25],
              [radius - 0.25, end],
              [0, end],
            ],
            18,
          ),
        );
      },
    },
    {
      name: 'tabs',
      material: COPPER,
      geometry: () =>
        mergeGeometries([-1, 1].map((side) => block(3.4, 0.4, 2.3, side * (TAB.x - 0.4), TAB.y - 0.65, TAB.z)))!,
    },
    {
      name: 'solder',
      material: plain(0xcfd2d7, 0.27, 1, 'foot'),
      geometry: () =>
        mergeGeometries(
          [-1, 1].map((side) =>
            new THREE.SphereGeometry(1.05, 10, 6).scale(1, 0.7, 1.3).translate(side * TAB.x, TAB.y, TAB.z),
          ),
        )!,
    },
  ],
  rooms: [
    { x0: -CAN.round, x1: CAN.round, z0: CAP.boss - 0.9, z1: CAN.front, top: 2 * AXIS + 0.3 },
    { x0: -FAN.reach, x1: FAN.reach, z0: CAN.front, z1: SHAFT.end, top: AXIS + FAN.reach },
  ],
  lead: {
    rooms: LEAD_ROOMS,
    shapes: (lie) =>
      leads(lie, [
        [3.4, 1, 4.6],
        [6.6, 0.8, 9.5],
        [TAB.x, 0.9, TAB.z - 2.4],
        [TAB.x, TAB.y, TAB.z],
      ]),
  },
  live() {
    const object = new THREE.Group();
    object.position.set(0, AXIS, 0);
    const blades = [0xef6a1f, 0xf4f2ec].map((color) =>
      grounded(
        new THREE.MeshStandardMaterial({ color, roughness: 0.4, side: THREE.DoubleSide, transparent: true }),
        'foot',
      ),
    );
    const blur = grounded(
      new THREE.MeshStandardMaterial({
        color: 0xf08a4c,
        roughness: 0.5,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
      }),
      'foot',
    );
    const one = blade();
    const at = (k: number): THREE.BufferGeometry => one.clone().rotateZ((k / FAN.blades) * Math.PI * 2);
    const middle = FAN.back + FAN.deep / 2;
    // One blade is white, so that each turn can be told from the next.
    const coloured = mergeGeometries([1, 2, 3].map(at))!.translate(0, 0, middle);
    const white = at(0).translate(0, 0, middle);
    const hub = turned(
      [
        [0, FAN.back],
        [FAN.hub, FAN.back],
        [FAN.hub, FAN.back + FAN.deep - 0.4],
        [FAN.hub - 0.4, FAN.back + FAN.deep],
        [0, FAN.back + FAN.deep],
      ],
      24,
    ).rotateX(Math.PI / 2);
    const ring = new THREE.RingGeometry(FAN.hub, FAN.reach, 48).translate(0, 0, middle);
    const turning = new THREE.Group().add(new THREE.Mesh(coloured, blades[0]), new THREE.Mesh(white, blades[1]));
    const disc = new THREE.Mesh(ring, blur);
    disc.visible = false;
    disc.renderOrder = 1;
    object.add(turning, disc, new THREE.Mesh(hub, plain(0xef6a1f, 0.4, 0, 'foot')));
    let motor: Motor | null = null;
    let turns = 0;
    let shown = 0.06;
    let mist = 0;
    turning.rotation.z = -shown * Math.PI * 2;
    return {
      object,
      update({ state }) {
        const now = state as Motor | null;
        // The power's come on, or gone: it carries on from where it was.
        if (now !== motor) turns = now?.turns ?? 0;
        motor = now;
        const step = Math.max(-MOST, Math.min(MOST, now ? now.turns - turns : 0));
        turns = now?.turns ?? 0;
        const speed = now ? Math.abs(now.speed) / (2 * Math.PI) : 0;
        const fog = THREE.MathUtils.smoothstep(speed, CLEAR, BLURRED);
        if (Math.abs(step) < 1e-4 && Math.abs(fog - mist) < 0.004) return false;
        shown = (shown + step) % 1;
        // Clockwise, seen from the end of the shaft.
        turning.rotation.z = -shown * Math.PI * 2;
        mist = fog;
        for (const m of blades) m.opacity = 1 - 0.8 * fog;
        for (const m of blades) m.depthWrite = fog < 0.5;
        blur.opacity = 0.55 * fog;
        disc.visible = fog > 0;
        return true;
      },
      dispose() {
        for (const g of [one, coloured, white, hub, ring]) g.dispose();
        for (const m of [...blades, blur]) m.dispose();
      },
    };
  },
};

/** Behind the board the shaft still points at you, with the leads round either side of the can to its cap. */
const FAR = 57.5;

export const DC_MOTOR: ModuleModel = {
  ...NEAR,
  far: {
    shapes: turnedShapes(NEAR.shapes, FAR),
    rooms: turnedRooms(NEAR.rooms, FAR),
    lead: {
      rooms: LEAD_ROOMS,
      shapes: (lie) =>
        leads(
          lie,
          [
            // Down in one long slope, clear of the fan.
            [7.4, 5, 5.2],
            [9.6, 1.3, 12.5],
            [10.2, 0.75, 20],
            [9.7, 0.75, FAR - TAB.z - 9],
            [8.7, 0.8, FAR - TAB.z - 2.6],
            [TAB.x, TAB.y, FAR - TAB.z],
          ],
          true,
        ),
    },
    live: () => turnedLive(NEAR.live!(), FAR),
  },
};
