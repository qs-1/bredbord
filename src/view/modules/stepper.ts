// A 28BYJ-48 stepper motor and the driver board it comes with, lying on the desk beside the breadboard: six jumper
// wires to the board, the motor's own five in their white plug, and a pointer on the shaft to see how far it's turned.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import type { Stepper } from '../../engine/sim/modules/stepper';
import { canvasFont } from '../../fonts';
import { chipBody } from '../chip-model';
import { grounded } from '../grounding';
import { clearPlastic, LED_HEX, WIRE_HEX } from '../materials';
import { block, mergeGeometries, moulded, roundedBox, turned } from '../solids';
import { canvas2d, resistorTexture, toTexture } from '../textures';
import {
  board,
  leadPath,
  once,
  PCB,
  pinX,
  plain,
  PLUG,
  plugRoom,
  plugs,
  wires,
  turnedAt,
  turnedRooms,
  turnedShapes,
  type BoardSpec,
  type Lie,
  type Live,
  type At,
  type ModuleModel,
  type Print,
  type Room,
  type Shape,
} from './kit';

/** The driver board, and where things are on it, measured from its corner by IN1 (which is where they are in photos). */
const SPEC: BoardSpec = {
  x0: -17.5,
  x1: 17.5,
  z0: 5,
  z1: 37,
  color: 'green',
  pins: [],
  desk: 1.9,
  corner: 0.5,
  hole: 3,
  holes: [
    [-14.9, 7.6],
    [14.9, 7.6],
    [-14.9, 34.4],
    [14.9, 34.4],
  ],
  print,
};
const TOP = SPEC.desk! + PCB;
const at = (x: number, z: number): [number, number] => [SPEC.x0 + x, SPEC.z0 + z];

const INPUTS = Array.from({ length: 4 }, (_, i) => at(6.5, 5.7 + i * PITCH));
const POWER = Array.from({ length: 4 }, (_, i) => at(10.1 + i * PITCH, 27.4));
const CHIP = at(13.5, 10.4);
const SOCKET = at(22.3, 7.5);
const LEDS = Array.from({ length: 4 }, (_, i) => at(28.8, 5.3 + i * 4.5));
const RESISTORS = Array.from({ length: 4 }, (_, i) => at(21.1 + i * 2.45, 25.3));
const DROP = at(12.8, 23.1);

/** The motor, standing on its back with its shaft up: the middle of its can, and how far the shaft is off it. */
const MOTOR = { x: 0, z: 67.5, radius: 14, height: 19, shaft: 8 };
/** The blue cover its wires come out of, on the side towards its driver board. */
const COVER = { width: 14.6, reach: 17.2, bottom: 3.2, top: 18.3 };
const EXIT = { y: 15.2, z: MOTOR.z - COVER.reach };
const SHAFT = { x: MOTOR.x, z: MOTOR.z + MOTOR.shaft, top: MOTOR.height + 10 };
/** The pointer pushed onto the shaft. */
const POINTER = { y: MOTOR.height + 4, thick: 1.6, hub: 4, reach: 16.5 };

const BLACK = plain(0x2b2c2f, 0.44, 0, 'foot');
const TIN = plain(0xcfd2d7, 0.27, 1, 'foot');
const ZINC = plain(0xcdd0d0, 0.45, 0.8, 'foot');
const WHITE = plain(0xf1efe8, 0.4, 0, 'foot');
const JUMPERS = [WIRE_HEX.orange, WIRE_HEX.yellow, WIRE_HEX.green, WIRE_HEX.blue, WIRE_HEX.black, WIRE_HEX.red];
/** The motor's own wires: its coils, and red for what they share. */
const COILS = [0x2a4fc0, 0xe98bb4, 0xeebf2b, 0xea7a28, 0xcf2f30];

function print(p: Print): void {
  const { g } = p;
  const line = (points: [number, number][]): void => {
    g.strokeStyle = '#eef2f6';
    g.lineWidth = p.mm(0.2);
    g.beginPath();
    points.forEach(([x, z], i) => g[i ? 'lineTo' : 'moveTo'](p.x(x), p.z(z)));
    g.stroke();
  };
  const pad = (x: number, z: number, r = 0.95): void => {
    g.fillStyle = '#c3c7cb';
    g.beginPath();
    g.arc(p.x(x), p.z(z), p.mm(r), 0, Math.PI * 2);
    g.fill();
  };
  for (let i = 0; i < 7; i++) p.text(`IN${i + 1}`, ...at(3.2, 5.7 + i * PITCH), 1.45);
  p.outline(...at(5.2, 4.4), ...at(7.8, 22.3));
  p.outline(...at(5.2, 22.3), ...at(7.8, 30.8));
  p.text('STEPPER', ...at(6.5, 26.55), 1.55, -Math.PI / 2);
  for (let i = 4; i < 7; i++) pad(...at(6.5, 5.7 + i * PITCH));
  'ABCD'.split('').forEach((name, i) => p.text(name, ...at(25.6, LEDS[i][1] - SPEC.z0), 1.55, Math.PI / 2));
  for (const [x, z] of LEDS)
    for (const from of [-Math.PI / 2 + 0.75, Math.PI / 2 + 0.75]) {
      g.strokeStyle = '#eef2f6';
      g.lineWidth = p.mm(0.2);
      g.beginPath();
      g.arc(p.x(x), p.z(z), p.mm(2.15), from, from + 2.5);
      g.stroke();
    }
  for (const [x, z] of RESISTORS) {
    p.outline(x - 1.05, z - 2, x + 1.05, z + 2);
    pad(x, z - 2.9, 0.8);
    pad(x, z + 2.9, 0.8);
  }
  const [dx, dz] = DROP;
  pad(dx - 2.6, dz);
  pad(dx + 2.6, dz);
  line([
    [dx - 2.4, dz - 1.3],
    [dx, dz - 1.75],
    [dx + 2.4, dz - 1.3],
  ]);
  line([
    [dx - 2.4, dz + 1.3],
    [dx, dz + 1.75],
    [dx + 2.4, dz + 1.3],
  ]);
  const [[left, row], , , [right]] = POWER;
  p.outline(left - 1.45, row - 1.45, right + 1.45, row + 1.45);
  p.text('−', left, row + 2.05, 1.5);
  p.text('+', left + PITCH, row + 2.05, 1.5);
  p.text('5–12 V', ...at(11.7, 30.95), 1.3);
  p.text('ULN2003', ...at(22.6, 30.95), 1.3);
}

const words = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) =>
  once(() => {
    const [canvas, g] = canvas2d(w * 40, h * 40);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    draw(g, canvas.width, canvas.height);
    return grounded(
      new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.5, transparent: true, depthWrite: false }),
      'foot',
    );
  });

/** A round plate with an ear either side, the pressed lid of the can. */
function lid(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const { radius } = MOTOR;
  const ear = 3.5;
  const out = 17.5;
  // Seen from above, the way round from the back of the right ear, and out over the blue cover.
  const meets = Math.asin(ear / radius);
  const tongue = 6.4;
  const from = Math.acos(tongue / (radius - 0.35));
  s.absarc(0, 0, radius - 0.35, meets, from, false);
  s.lineTo(tongue, COVER.reach - 2.6)
    .lineTo(tongue - 1.2, COVER.reach - 1.4)
    .lineTo(1.2 - tongue, COVER.reach - 1.4)
    .lineTo(-tongue, COVER.reach - 2.6);
  s.absarc(0, 0, radius - 0.35, Math.PI - from, Math.PI - meets, false);
  s.lineTo(-out, ear).absarc(-out, 0, ear, Math.PI / 2, 1.5 * Math.PI, false);
  s.absarc(0, 0, radius - 0.35, Math.PI + meets, 2 * Math.PI - meets, false);
  s.lineTo(out, -ear).absarc(out, 0, ear, -Math.PI / 2, Math.PI / 2, false);
  for (const side of [-1, 1]) s.holes.push(new THREE.Path().absarc(side * out, 0, 2.1, 0, Math.PI * 2, true));
  return new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelEnabled: false, curveSegments: 12 })
    .rotateX(-Math.PI / 2)
    .translate(0, MOTOR.height - 0.75, 0);
}

/** The end of the shaft, with its two flats. */
function shaft(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const flat = Math.asin(1.5 / 2.5);
  s.absarc(0, 0, 2.5, -flat, flat, false).absarc(0, 0, 2.5, Math.PI - flat, Math.PI + flat, false);
  return new THREE.ExtrudeGeometry(s, {
    depth: SHAFT.top - MOTOR.height - 3.9,
    bevelThickness: 0.3,
    bevelSize: 0.3,
    bevelOffset: -0.3,
    bevelSegments: 1,
    curveSegments: 8,
  })
    .rotateX(-Math.PI / 2)
    .translate(0, MOTOR.height + 3.6, 0);
}

function pointer(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const { hub, reach, thick, y } = POINTER;
  // A hand like a clock's, pointing away from you at the start.
  const wide = 1.35;
  s.absarc(0, 0, hub, Math.PI / 2 + 0.55, Math.PI / 2 - 0.55 + Math.PI * 2, false);
  s.lineTo(wide, reach - 4.2)
    .lineTo(wide + 1.5, reach - 4.2)
    .lineTo(0, reach)
    .lineTo(-wide - 1.5, reach - 4.2)
    .lineTo(-wide, reach - 4.2);
  return new THREE.ExtrudeGeometry(s, {
    depth: thick - 0.3,
    bevelThickness: 0.15,
    bevelSize: 0.15,
    bevelOffset: -0.15,
    bevelSegments: 1,
    curveSegments: 14,
  })
    .rotateX(-Math.PI / 2)
    .translate(0, y, 0);
}

const lens = once(() =>
  grounded(
    clearPlastic(new THREE.MeshStandardMaterial({ color: 0xb9bcc0, roughness: 0.08, transparent: true, opacity: 0.5 })),
    'foot',
  ),
);
/** How tall its LEDs stand on the board, and the middle of their domes. */
const LED = { radius: 1.45, straight: 3.8, flange: 1.7 };

/** The 4 pins of a header along `places`, in its black strip. */
const strip = (places: readonly (readonly [number, number])[]): THREE.BufferGeometry[] =>
  places.map(([x, z]) => block(2.5, 2.5, 2.5, x, TOP + 1.25, z, 0.35));
const JACK = TOP + 2.5;
/** Where the jumper wires go in, on the header pins for IN1, IN2, IN3, IN4, − and +. */
const ENDS = [...INPUTS, POWER[0], POWER[1]];

const DRIVER: readonly Shape[] = [
  ...board(SPEC),
  {
    name: 'soldered',
    material: TIN,
    geometry: () =>
      mergeGeometries(
        [
          // What it stands on: the ends of the pins soldered through it.
          ...[...INPUTS, ...POWER, ...LEDS, ...RESISTORS].map(([x, z]) =>
            new THREE.ConeGeometry(0.8, SPEC.desk!, 6, 1, true).rotateX(Math.PI).translate(x, SPEC.desk! / 2, z),
          ),
          // The jumper's pins, and the resistors' legs.
          ...POWER.slice(2).map(([x, z]) => block(0.64, 0.5, 0.64, x, JACK + 6.1, z)),
          ...RESISTORS.flatMap(([x, z]) => [
            block(0.5, 0.5, 5.8, x, TOP + 1.05, z),
            ...[-2.9, 2.9].map((d) => new THREE.SphereGeometry(0.62, 6, 4).translate(x, TOP + 0.3, z + d)),
          ]),
          ...[-2.6, 2.6].map((d) => new THREE.SphereGeometry(0.62, 6, 4).translate(DROP[0] + d, TOP + 0.3, DROP[1])),
          block(5.4, 0.5, 0.5, DROP[0], TOP + 0.7, DROP[1]),
        ].map((g) => g.toNonIndexed()),
      )!,
  },
  {
    name: 'black',
    material: BLACK,
    geometry: () => {
      const [cx, cz] = CHIP;
      const [[, row], , [jx]] = POWER;
      return mergeGeometries([
        ...strip(INPUTS),
        ...strip(POWER),
        // The jumper wires' ends pushed down on them, and the link that joins the last two.
        ...ENDS.map(([x, z]) => block(2.48, PLUG, 2.48, x, JACK + PLUG / 2, z, 0.3)),
        block(2 * PITCH - 0.3, 6, 2.5, jx + PITCH / 2, JACK + 3, row, 0.4),
        // The chip's socket: a frame with the chip's legs down its sides.
        block(10.2, 1.5, 20.6, cx, TOP + 0.75, cz, 0.3),
        ...[-1, 1].map((side) => block(1.9, 3, 20.6, cx + side * 4.15, TOP + 2.6, cz, 0.3)),
        ...[-1, 1].map((side) => block(6.5, 3, 1, cx, TOP + 2.6, cz + side * 9.8, 0.3)),
      ])!;
    },
  },
  {
    name: 'chip-legs',
    material: TIN,
    geometry: () =>
      mergeGeometries(
        Array.from({ length: 16 }, (_, i) => {
          const side = i % 2 ? 1 : -1;
          const z = CHIP[1] + (Math.floor(i / 2) - 3.5) * PITCH;
          return [
            block(1.5, 0.3, 1.45, CHIP[0] + side * 3.55, TOP + 6.05, z),
            block(0.3, 2.6, 1.45, CHIP[0] + side * 4.2, TOP + 4.9, z),
          ];
        }).flat(),
      )!,
  },
  {
    name: 'chip',
    material: BLACK,
    geometry: () =>
      chipBody(19.4, 6.4, 4.4, 3.3, 6.05, { length: 18.8, width: 5.8 })
        .rotateY(-Math.PI / 2)
        .translate(CHIP[0], TOP, CHIP[1]),
  },
  {
    name: 'marking',
    material: words(14, 3, (g, w, h) => {
      g.fillStyle = '#a9a8a4';
      g.font = canvasFont('label', 500, h * 0.78);
      g.fillText('ULN2003AN', w / 2, h / 2, w);
    }),
    geometry: () =>
      new THREE.PlaneGeometry(14, 3)
        .rotateX(-Math.PI / 2)
        .rotateY(-Math.PI / 2)
        .translate(CHIP[0], TOP + 7.72, CHIP[1] + 0.8),
  },
  {
    name: 'white',
    material: WHITE,
    geometry: () => {
      const [x, z] = SOCKET;
      return mergeGeometries([
        // The socket's shroud, open on the side of its keys, and the plug in it.
        block(0.8, 7, 14.9, x - 2.5, TOP + 3.5, z, 0.2),
        block(0.8, 7, 14.9, x + 2.5, TOP + 3.5, z, 0.2),
        ...[-1, 1].map((side) => block(5, 7, 0.8, x, TOP + 3.5, z + side * 7.05, 0.2)),
        block(4, 8.6, 13, x, TOP + 5.3, z, 0.3),
        ...[-1, 1].map((side) => block(0.8, 2.2, 3, x + 2.1, TOP + 8.6, z + side * 4, 0.2)),
      ])!;
    },
  },
  {
    name: 'dimples',
    material: plain(0x8f8d86, 0.6, 0, 'foot'),
    geometry: () =>
      mergeGeometries(
        Array.from({ length: 5 }, (_, i) =>
          new THREE.CylinderGeometry(0.95, 0.95, 0.04, 8).translate(SOCKET[0], TOP + 9.61, SOCKET[1] + (i - 2) * 2.5),
        ),
      )!,
  },
  {
    name: 'resistors',
    material: once(() =>
      grounded(new THREE.MeshStandardMaterial({ map: resistorTexture(510), roughness: 0.4 }), 'foot'),
    ),
    geometry: () => {
      const body = turned(
        [0.55, 0.92, 0.98, 0.92, 0.84, 0.82, 0.82, 0.84, 0.92, 0.98, 0.92, 0.55].map((r, i) => [
          r,
          (i / 11 - 0.5) * 3.5,
        ]),
        10,
      ).rotateX(Math.PI / 2);
      return mergeGeometries(RESISTORS.map(([x, z]) => body.clone().translate(x, TOP + 1.05, z)))!;
    },
  },
  {
    name: 'drop',
    material: plain(0xe0981f, 0.22, 0, 'foot'),
    geometry: () => new THREE.SphereGeometry(1, 14, 9).scale(2.1, 1.5, 1.15).translate(DROP[0], TOP + 1.6, DROP[1]),
  },
  {
    name: 'dies',
    material: TIN,
    geometry: () =>
      mergeGeometries(
        LEDS.flatMap(([x, z]) => [
          block(0.69, 2.4, 0.69, x + 0.35, TOP + 1.7, z),
          block(0.45, 2.7, 0.5, x - 0.6, TOP + 1.8, z),
        ]),
      )!,
  },
  {
    name: 'lenses',
    material: lens,
    geometry: () => {
      const { radius, straight, flange } = LED;
      const dome: [number, number][] = Array.from({ length: 6 }, (_, i) => {
        const a = ((i + 1) / 6) * (Math.PI / 2);
        return [radius * Math.cos(a), straight + radius * Math.sin(a)];
      });
      const one = turned([[flange, 0.2], [flange, 1], [radius, 1.05], [radius, straight], ...dome], 16);
      return mergeGeometries(LEDS.map(([x, z]) => one.clone().translate(x, TOP, z)))!;
    },
  },
];

const STEP_MOTOR: readonly Shape[] = [
  {
    name: 'can',
    material: ZINC,
    geometry: () => {
      const { radius: r, height: h } = MOTOR;
      return mergeGeometries([
        turned(
          [
            [0, 0],
            [r - 1, 0],
            [r - 0.3, 0.3],
            [r, 1],
            [r, h - 0.5],
            [r - 0.35, h - 0.1],
            [r - 0.9, h - 0.1],
          ],
          44,
        ).toNonIndexed(),
        lid(),
        // The collar the shaft comes up through.
        turned(
          [
            [4.5, h - 0.1],
            [4.5, h + 1.2],
            [4.2, h + 1.5],
            [2.6, h + 1.5],
          ],
          32,
        )
          .toNonIndexed()
          .translate(0, 0, MOTOR.shaft),
        // Where the pins of its gears are riveted over.
        ...[
          [-3.4, -1.6],
          [3.6, 2.2],
          [1.6, -3.8],
        ].map(([x, z]) => new THREE.CylinderGeometry(0.75, 0.75, 0.12, 12).toNonIndexed().translate(x, h + 0.1, z)),
      ])!.translate(MOTOR.x, 0, MOTOR.z);
    },
  },
  {
    name: 'dark',
    material: plain(0x3a3c3f, 0.7, 0.2, 'foot'),
    geometry: () =>
      // The gaps round the lid where the can is bent over to hold it.
      mergeGeometries(
        [0.62, 1.2, 1.94, 2.52, 3.55, 5.87].map((a) =>
          block(0.5, 0.1, 3, MOTOR.radius - 0.75, MOTOR.height + 0.05, 0).rotateY(-a),
        ),
      )!.translate(MOTOR.x, 0, MOTOR.z),
  },
  {
    name: 'cover',
    material: plain(0x2487d8, 0.38, 0, 'foot'),
    geometry: () => {
      const { width, reach, bottom, top } = COVER;
      const deep = reach - 9;
      return mergeGeometries([
        moulded(roundedBox(width, deep, 0.6), [
          [bottom, 0.3],
          [bottom + 0.3, 0],
          [top - 0.4, 0],
          [top, 0.3],
        ]).translate(0, 0, -reach + deep / 2),
        moulded(roundedBox(width + 2.2, 4.6, 0.5), [
          [bottom + 2, 0.2],
          [bottom + 2.2, 0],
          [top - 1.6, 0],
          [top - 1.4, 0.2],
        ]).translate(0, 0, -reach + 6),
      ])!.translate(MOTOR.x, 0, MOTOR.z);
    },
  },
  {
    name: 'type',
    material: words(15, 11, (g, w, h) => {
      g.fillStyle = '#6d6248';
      g.font = canvasFont('mono', 500, h * 0.2);
      ['STEP MOTOR', '28BYJ-48', '5V DC'].forEach((line, i) => g.fillText(line, w / 2, h * (0.2 + i * 0.3)));
    }),
    geometry: () => {
      const span = 15 / MOTOR.radius;
      return new THREE.CylinderGeometry(
        MOTOR.radius + 0.03,
        MOTOR.radius + 0.03,
        11,
        16,
        1,
        true,
        -span / 2,
        span,
      ).translate(MOTOR.x, 9.3, MOTOR.z);
    },
  },
];

const DRIVER_ROOMS: readonly Room[] = [
  { x0: SPEC.x0, x1: SPEC.x1, z0: SPEC.z0, z1: SPEC.z1, top: TOP + 9.6 },
  // The ends of the jumper wires, standing up.
  { x0: ENDS[0][0] - 1.3, x1: ENDS[0][0] + 1.3, z0: ENDS[0][1] - 1.3, z1: ENDS[3][1] + 1.3, top: JACK + PLUG },
  { x0: ENDS[4][0] - 1.3, x1: ENDS[5][0] + 1.3, z0: ENDS[4][1] - 1.3, z1: ENDS[4][1] + 1.3, top: JACK + PLUG },
];
const MOTOR_ROOMS: readonly Room[] = [
  { x0: -5, x1: 5, z0: SPEC.z1, z1: EXIT.z, top: EXIT.y + 1 },
  {
    x0: MOTOR.x - MOTOR.radius,
    x1: MOTOR.x + MOTOR.radius,
    z0: EXIT.z,
    z1: MOTOR.z + MOTOR.radius,
    top: MOTOR.height + 0.2,
  },
  {
    x0: MOTOR.x - 21,
    x1: MOTOR.x + 21,
    z0: MOTOR.z - 3.5,
    z1: MOTOR.z + 3.5,
    top: MOTOR.height + 0.2,
    bottom: MOTOR.height - 0.8,
  },
  {
    x0: SHAFT.x - POINTER.reach,
    x1: SHAFT.x + POINTER.reach,
    z0: SHAFT.z - POINTER.reach,
    z1: SHAFT.z + POINTER.reach,
    top: SHAFT.top,
    bottom: MOTOR.height + 0.2,
  },
];

/** The other way round, the driver board stays where it is: only its printing faces the other way. */
const ROUND = SPEC.z0 + SPEC.z1;
const placed = (at: At, far: boolean): At => (far ? turnedAt(at, ROUND) : at);

/** The motor's own five wires, from its plug on the driver board to under its blue cover. */
const cable = (far: boolean): Shape =>
  wires(
    'cable',
    () =>
      COILS.map((color, i) => {
        const [x, y, z] = placed([SOCKET[0], TOP + 9.4, SOCKET[1] + (i - 2) * 2.5], far);
        // How many of them are nearer to the motor in the plug: those go over the top of the rest.
        const behind = far ? i : 4 - i;
        const to = MOTOR.x + (i - 2) * 1.9;
        return {
          color,
          radius: 0.62,
          path: [
            [x, y, z],
            [x, y + 3, z],
            [x * 0.85 + (i - 2) * 0.7, y + 3.4 + behind * 1.4, z + 6 + behind * 0.6],
            [x * 0.5 + (i - 2) * 1.15, 10 + Math.abs(i - 2) * 0.5, SPEC.z1 + 3.5],
            [to * 0.75, 11.6, EXIT.z - 4.2],
            [to, EXIT.y, EXIT.z - 0.4],
            [to, EXIT.y, EXIT.z + 1],
          ].map(([px, py, pz]) => new THREE.Vector3(px, py, pz)),
        };
      }),
    'foot',
  );

/** Six jumper wires. Those that go further go higher, so they pass over the others. */
const jumpers = (lie: Lie, far: boolean): Shape[] => {
  const ends = ENDS.map(([x, z]) => placed([x, JACK + PLUG, z], far));
  const order = [...ends].sort((a, b) => a[2] - b[2]);
  return [
    ...plugs(6, 1),
    wires('leads-wires', () =>
      ends.map(([x, y, z], i) => ({
        color: JUMPERS[i],
        path: leadPath(
          lie,
          [pinX(lie.crossed ? 5 - i : i, 6), PLUG, 0],
          [
            [x, y + 6, z - 3.4],
            [x, y + 2.5, z],
            [x, y - 0.2, z],
          ],
          order.indexOf(ends[i]) * 1.5,
        ),
      })),
    ),
  ];
};

function live(far: boolean): Live {
  const object = new THREE.Group();
  const turning = new THREE.Group();
  turning.position.set(SHAFT.x, 0, SHAFT.z);
  const start = far ? Math.PI : 0;
  turning.rotation.y = start;
  const parts = [
    [shaft(), plain(0xc9a24d, 0.3, 0.95, 'foot')],
    [pointer(), plain(0xe04a28, 0.45, 0, 'foot')],
  ] as const;
  for (const [geometry, material] of parts) turning.add(new THREE.Mesh(geometry, material));
  object.add(turning);
  let motor: Stepper | null = null;
  let from = 0;
  let shown = 0;
  let at = 0;
  const lit = new Float64Array(4);
  const leds = LEDS.map(([x, z]) => ({
    at: new THREE.Vector3(...placed([x, TOP + LED.straight + 0.46, z], far)),
    color: LED_HEX.red,
    scale: 1.23,
    level: 0,
  }));
  return {
    object,
    update({ state }) {
      const now = state as Stepper | null;
      if (now !== motor) {
        // Turned on again, it's where it was left.
        from = shown - (now?.degrees ?? 0);
        motor = now;
        at = now?.at ?? 0;
        for (let k = 0; k < 4; k++) lit[k] = now?.lit[k] ?? 0;
      }
      let changed = false;
      const degrees = now ? from + now.degrees : shown;
      if (Math.abs(degrees - shown) > 0.04) {
        shown = degrees;
        turning.rotation.y = start - THREE.MathUtils.degToRad(degrees);
        changed = true;
      }
      const gone = now ? now.at - at : 0;
      const bright = now ? Math.max(0, Math.min(1, (now.volts - 1.9) / 2.6)) : 0;
      for (let k = 0; k < 4; k++) {
        // The part of the time since the last picture that it was on: all or none of it when nothing has happened since.
        const part = !now ? 0 : gone > 0 ? (now.lit[k] - lit[k]) / gone : (now.coils >> k) & 1;
        if (now) lit[k] = now.lit[k];
        const level = Math.round(Math.max(0, Math.min(1, part)) * bright * 32) / 32;
        if (level === leds[k].level) continue;
        leds[k].level = level;
        changed = true;
      }
      if (now) at = now.at;
      return changed;
    },
    leds: () => leds,
    dispose: () => parts.forEach(([geometry]) => geometry.dispose()),
  };
}

const stepper = (far: boolean): ModuleModel => ({
  shapes: [...(far ? turnedShapes(DRIVER, ROUND) : DRIVER), ...STEP_MOTOR, cable(far)],
  rooms: [...(far ? turnedRooms(DRIVER_ROOMS, ROUND) : DRIVER_ROOMS), ...MOTOR_ROOMS],
  lead: { rooms: [plugRoom(6)], shapes: (lie) => jumpers(lie, far) },
  live: () => live(far),
});

/** Behind the board its printing still reads the right way up, and its pointer starts pointing away from you. */
export const STEPPER: ModuleModel = { ...stepper(false), far: stepper(true) };
