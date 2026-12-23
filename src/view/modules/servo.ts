// An SG90 micro servo standing on the desk beside the board: a clear blue case with its motor and gears showing
// through, a white arm on top that turns, and its flat lead running to a plug in the breadboard.

import * as THREE from 'three';
import type { Servo } from '../../engine/sim/modules/servo';
import { canvasFont } from '../../fonts';
import { grounded } from '../grounding';
import { clearPlastic } from '../materials';
import { block, mergeGeometries, moulded, roundedBox, turned } from '../solids';
import { canvas2d, toTexture } from '../textures';
import {
  leadPath,
  once,
  pinX,
  plain,
  PLUG,
  plugRoom,
  plugs,
  wires,
  turnedLive,
  turnedRooms,
  turnedShapes,
  type At,
  type Lie,
  type ModuleModel,
  type Wire,
} from './kit';

/** Its case, mm, and where its middle stands: far enough off for the arm to swing clear of the breadboard. */
const CASE = { length: 22.6, width: 12.2, height: 22.6, x: -3, z: 24 };
const EAR = { reach: 4.8, bottom: 15.9, thick: 2.5, hole: 2.1 };
/** The gearbox's two round towers: over the shaft, and over the gear next to it. */
const TOWER = { radius: 5.9, top: 26.6, second: 2.7, apart: 7.4 };
const SHAFT = CASE.x + CASE.length / 2 - TOWER.radius - 0.1;
/** The arm: from the middle of its hub, and how high it lies. */
const ARM = { reach: 18.4, wide: 5.6, tip: 3.9, thick: 1.5, hub: 3.5, y: 29.4 };
/** Where the lead goes in, low down at the shaft's end. */
const ENTRY = { x: CASE.x + CASE.length / 2, y: 4.4 };

const BROWN = 0x5b3423;
const RED = 0xc0282c;
const ORANGE = 0xf08a1d;
/** The three wires of the lead are moulded together, this far apart. */
const FLAT = 1.3;

const NYLON = plain(0xf3f2ec, 0.42, 0, 'foot');
const STEEL = plain(0xc4c8cd, 0.3, 1, 'foot');
const DARK = plain(0x2b2c2f, 0.5, 0, 'foot');

const clear = once(() =>
  grounded(
    clearPlastic(new THREE.MeshStandardMaterial({ color: 0x031b82, roughness: 0.1, transparent: true, opacity: 0.77 })),
    'foot',
  ),
);

/** The case, its lid and foot marked off by seams, with the towers over the gears and the ears it's screwed down by. */
function shell(): THREE.BufferGeometry {
  const { length, width, height, x, z } = CASE;
  const body = moulded(roundedBox(length, width, 0.7), [
    [0, 0.35],
    [0.35, 0],
    [4.6, 0],
    [4.7, 0.22],
    [4.9, 0.22],
    [5, 0],
    [15.7, 0],
    [15.8, 0.22],
    [16, 0.22],
    [16.1, 0],
    [height - 0.35, 0],
    [height, 0.35],
  ]);
  // Both towers are one moulding: a round one with a small one leaning on it.
  const towers = moulded(
    (inset) => {
      const [big, small] = [TOWER.radius - inset, TOWER.second - inset];
      const out: THREE.Vector2[] = [];
      for (let i = 0; i <= 28; i++) {
        const a = -2.62 + (i / 28) * 5.24;
        out.push(new THREE.Vector2(big * Math.cos(a), big * Math.sin(a)));
      }
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI / 2 + (i / 10) * Math.PI;
        out.push(new THREE.Vector2(small * Math.cos(a) - TOWER.apart, small * Math.sin(a)));
      }
      return out;
    },
    [
      [height - 0.2, 0],
      [TOWER.top - 0.4, 0],
      [TOWER.top, 0.4],
    ],
  ).translate(length / 2 - TOWER.radius - 0.1, 0, 0);
  const ears = [-1, 1].map((side) => {
    const s = new THREE.Shape();
    const [d, slot] = [width / 2, 0.55];
    const [hole, end] = [EAR.reach - 2.5, EAR.reach];
    // The hole is open to the end, so that it goes on and off its screw.
    const bite = Math.asin(slot / (EAR.hole / 2));
    s.moveTo(-0.3, -d + 0.3)
      .lineTo(end - 0.6, -d + 0.3)
      .quadraticCurveTo(end, -d + 0.3, end, -d + 0.9)
      .lineTo(end, -slot)
      .absarc(hole, 0, EAR.hole / 2, -bite, bite, true)
      .lineTo(end, slot)
      .lineTo(end, d - 0.9)
      .quadraticCurveTo(end, d - 0.3, end - 0.6, d - 0.3)
      .lineTo(-0.3, d - 0.3);
    return new THREE.ExtrudeGeometry(s, { depth: EAR.thick, bevelEnabled: false, curveSegments: 10 })
      .rotateX(-Math.PI / 2)
      .rotateY(side < 0 ? Math.PI : 0)
      .translate((side * length) / 2, EAR.bottom, 0);
  });
  return mergeGeometries([body, towers, ...ears].map((g) => (g.deleteAttribute('uv'), g)))!.translate(x, 0, z);
}

/** A gear of the train, `teeth` round it. */
function gear(radius: number, thick: number, teeth: number, x: number, y: number): THREE.BufferGeometry {
  const s = new THREE.Shape(
    Array.from({ length: teeth * 4 }, (_, i) => {
      const a = (i / (teeth * 4)) * Math.PI * 2;
      const r = i % 4 < 2 ? radius : radius - 0.55;
      return new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));
    }),
  );
  return new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(x, y, 0);
}

function label(): THREE.Material {
  const [w, h] = [17.4 * 32, 13.6 * 32];
  const [canvas, g] = canvas2d(w, h);
  const gold = '#e6cf86';
  g.fillStyle = '#17171a';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = gold;
  g.lineWidth = 8;
  g.strokeRect(18, 18, w - 36, h - 36);
  g.fillStyle = gold;
  g.fillRect(40, h * 0.42, w - 80, h * 0.25);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = canvasFont('label', 600, 104);
  g.fillText('MICRO SERVO', w / 2, h * 0.245, w - 84);
  g.fillText('SG90', w / 2, h * 0.825, w - 84);
  g.fillStyle = '#17171a';
  g.fillText('9 g', w / 2, h * 0.552);
  return grounded(new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.35 }), 'foot');
}

/** The arm lying along +x from the middle of the shaft: `end` is the last of it, painted red. */
function arm(end: boolean): THREE.BufferGeometry {
  const { reach, wide, tip, thick, hub, y } = ARM;
  const s = new THREE.Shape();
  const paint = reach - 4.6;
  const half = (x: number): number => wide / 2 + ((tip - wide) / 2) * (x / (reach - tip / 2));
  const from = end ? paint : 0;
  const to = end ? reach - tip / 2 : paint;
  s.moveTo(from, -half(from)).lineTo(to, -half(to));
  if (end) s.absarc(to, 0, tip / 2, -Math.PI / 2, Math.PI / 2);
  s.lineTo(to, half(to)).lineTo(from, half(from));
  const holes = end ? [reach - 2] : [5.4, 7.5, 9.6, 11.7];
  for (const x of holes) s.holes.push(new THREE.Path().absarc(x, 0, 0.5, 0, Math.PI * 2, true));
  const flat = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, curveSegments: 6 })
    .rotateX(-Math.PI / 2)
    .translate(0, y, 0);
  if (end) return flat;
  const cap = turned(
    [
      [hub, y - 0.6],
      [hub, y + thick + 0.35],
      [hub - 0.3, y + thick + 0.6],
      [1.75, y + thick + 0.6],
      [1.75, y + thick - 0.5],
      [0, y + thick - 0.5],
    ],
    28,
  );
  return mergeGeometries([flat, cap].map((g) => (g.deleteAttribute('uv'), g)))!;
}

/**
 * The lead's three wires side by side: they turn over from lying flat in the plug to standing on edge in the bend, and
 * go in at the shaft's end of the case, or `far`, where that end is when the case is turned round.
 */
function lead(lie: Lie, far: boolean): Wire[] {
  const { x, y } = ENTRY;
  const z = far ? FAR - CASE.z : CASE.z;
  const side = far ? -1 : 1;
  const middle = (
    [
      [x + 5.2, 6.4, z - 16.5],
      [x + 8.6, 3, z - 10.5],
      [x + 9.4, 2.9, z - 6],
      [x + 7, 3.5, z - 1.7],
      [x + 3, y, z],
      [x - 0.6, y, z],
    ] as const
  ).map(([px, py, pz]): At => [side * px, py, pz]);
  // Which way the orange one is from the middle, at the places the lead goes by; from the plug to the board's edge it
  // comes round from its side of the row.
  const turnedTo: At[] = [
    [0, 1, 0],
    [0, 1, 0],
    [0, 0.95, -0.3 * side],
    [0, 0.6, -0.8 * side],
    [0, 0, -side],
    [0, 0, -side],
  ];
  const path = leadPath(lie, [0, PLUG, 0], middle);
  const before = path.length - middle.length;
  return [BROWN, RED, ORANGE].map((color, i) => {
    const off = (i - 1) * FLAT;
    const inPlug = pinX(lie.crossed ? 2 - i : i, 3);
    return {
      color,
      radius: 0.68,
      path: path.map((p, k) => {
        if (k < 2) return p.clone().setX(p.x + inPlug);
        const [dx, dy, dz] =
          k >= before ? turnedTo[k - before] : k === 2 ? [lie.crossed ? -0.75 : 0.75, 0.66, 0] : [0, 1, 0];
        return p.clone().add(new THREE.Vector3(dx, dy, dz).multiplyScalar(off));
      }),
    };
  });
}

/** Behind the board it stands nearer: there its arm swings away from the board. */
const FAR = 2 * CASE.z - 3;

const NEAR: ModuleModel = {
  shapes: [
    { name: 'case', material: clear, geometry: shell },
    {
      name: 'motor',
      material: STEEL,
      geometry: () => new THREE.CylinderGeometry(4.6, 4.6, 10.6, 24).translate(CASE.x - 5, 10.2, CASE.z),
    },
    {
      name: 'gears',
      material: NYLON,
      geometry: () =>
        mergeGeometries([
          gear(5.1, 3, 26, SHAFT, 22.9),
          gear(4.3, 1.1, 22, SHAFT - 6.6, 19.4),
          gear(4.9, 1.1, 24, SHAFT - 0.8, 17.2),
          gear(3.4, 1.2, 18, SHAFT - 11, 17.4),
          // The knob by which it feels where its shaft is.
          new THREE.CylinderGeometry(4.4, 4.4, 6, 20).toNonIndexed().translate(SHAFT, 11.4, 0),
          turned([
            [2.5, TOWER.top - 0.3],
            [2.5, ARM.y - 0.6],
            [0, ARM.y - 0.6],
          ]).toNonIndexed(),
        ])!.translate(0, 0, CASE.z),
    },
    {
      name: 'circuit',
      material: plain(0x14402c, 0.5, 0, 'foot'),
      geometry: () => block(18, 1, 9.6, CASE.x, 3, CASE.z),
    },
    {
      name: 'label',
      material: once(label),
      geometry: () => new THREE.PlaneGeometry(17.4, 13.6).translate(CASE.x, 8.1, CASE.z + CASE.width / 2 + 0.03),
    },
  ],
  rooms: [
    {
      x0: CASE.x - CASE.length / 2,
      x1: CASE.x + CASE.length / 2,
      z0: CASE.z - CASE.width / 2,
      z1: CASE.z + CASE.width / 2,
      top: TOWER.top,
    },
    {
      x0: CASE.x - CASE.length / 2 - EAR.reach,
      x1: CASE.x + CASE.length / 2 + EAR.reach,
      z0: CASE.z - CASE.width / 2,
      z1: CASE.z + CASE.width / 2,
      top: EAR.bottom + EAR.thick,
      bottom: EAR.bottom,
    },
    // Where its arm swings, and where its lead lies.
    {
      x0: SHAFT - ARM.reach,
      x1: SHAFT + ARM.reach,
      z0: CASE.z - ARM.reach,
      z1: CASE.z + ARM.hub,
      top: ARM.y + ARM.thick + 0.6,
      bottom: ARM.y - 0.6,
    },
    { x0: ENTRY.x, x1: ENTRY.x + 10.5, z0: 6, z1: CASE.z + 2, top: 5.5 },
  ],
  lead: {
    rooms: [plugRoom(3)],
    shapes: (lie) => [...plugs(3, 3), wires('leads-wires', () => lead(lie, false))],
  },
  live() {
    const object = new THREE.Group();
    object.position.set(SHAFT, 0, CASE.z);
    const top = ARM.y + ARM.thick + 0.05;
    const parts = [
      [arm(false), NYLON],
      [arm(true), plain(0xd63a2f, 0.45, 0, 'foot')],
      [new THREE.CylinderGeometry(1.45, 1.45, 0.6, 18).translate(0, ARM.y + ARM.thick - 0.25, 0), STEEL],
      // The cross in its screw.
      [mergeGeometries([0.8, 2.37].map((a) => block(1.9, 0.06, 0.4, 0, top + 0.02).rotateY(a)))!, DARK],
    ] as const;
    for (const [geometry, material] of parts) object.add(new THREE.Mesh(geometry, material));
    let shown = NaN;
    return {
      object,
      update({ state }) {
        // It stays where it was left with the power off, and new ones are shipped at the middle.
        const angle = (state as Servo | null)?.angle ?? (Number.isNaN(shown) ? 90 : shown);
        if (Math.abs(angle - shown) < 0.05) return false;
        shown = angle;
        // Anticlockwise from the right, seen from above, as on a protractor.
        object.rotation.y = THREE.MathUtils.degToRad(angle);
        return true;
      },
      dispose: () => parts.forEach(([geometry]) => geometry.dispose()),
    };
  },
};

export const SERVO: ModuleModel = {
  ...NEAR,
  far: {
    shapes: turnedShapes(NEAR.shapes, FAR),
    rooms: turnedRooms(NEAR.rooms, FAR),
    lead: {
      rooms: NEAR.lead!.rooms,
      shapes: (lie) => [...plugs(3, 3), wires('leads-wires', () => lead(lie, true))],
    },
    live: () => turnedLive(NEAR.live!(), FAR),
  },
};
