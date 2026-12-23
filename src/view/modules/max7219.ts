// An 8 × 8 LED matrix on its MAX7219 board, lying on the desk beside the breadboard: the chip and the plugs of its
// lead at the breadboard's side, and the matrix towards you. The wire from DOUT, which is at the other end, goes round
// it on the desk and in underneath. Behind the breadboard it lies the other way, to be read from the same side: there
// DOUT is nearer, and the others go on underneath and up into their plugs at the back.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import type { Max7219 } from '../../engine/sim/modules/max7219';
import type { SpillLight } from '../grounding';
import { WIRE_HEX } from '../materials';
import { block } from '../solids';
import {
  leadPath,
  PCB,
  PCB_COLORS,
  pinX,
  PLUG,
  plugRoom,
  plugs,
  turnedLive,
  turnedRooms,
  turnedShapes,
  wires,
  type At,
  type BoardSpec,
  type Live,
  type ModuleModel,
  type Print,
  type Room,
  type Shape,
} from './kit';
import { chip, joint, letters, populated, rounds, row, tracks, type Smd } from './smd';

const DESK = 1.3;
const TOP = DESK + PCB;
const BOARD = { half: 16.4, z0: 8.5, z1: 58.9 };
const HEADER = { z: BOARD.z0 + 2.1, height: 2.5 };
const OUT_Z = BOARD.z1 - 1.5;
/** The matrix: a white box with a black face, and its dots. */
const FACE = { size: 32, z: BOARD.z1 - 3 - 16, height: 7.6, pitch: 4, dot: 1.52 };
const SHINES = TOP + FACE.height + 0.04;
/** Where the wire from DOUT goes past it. */
const LANE = -BOARD.half - 2.6;
/** The top of the plugs on its header, and how much higher than the one before a wire goes where they cross. */
const PLUGGED = TOP + HEADER.height + PLUG;
const CROSSING = 3;

/** DOUT, VCC, GND, DIN, CS and CLK. */
const WIRES = [WIRE_HEX.orange, WIRE_HEX.red, WIRE_HEX.black, WIRE_HEX.green, WIRE_HEX.yellow, WIRE_HEX.blue];
const IN = ['VCC', 'GND', 'DIN', 'CS', 'CLK'];
const COPPER = '#2c8650';

const matrix: Smd = {
  x: 0,
  z: FACE.z,
  print(g) {
    const half = FACE.size / 2;
    g.fillStyle = '#efeee9';
    g.fillRect(-half, -half, FACE.size, FACE.size);
    g.fillStyle = '#1b1b1d';
    g.fillRect(0.25 - half, 0.25 - half, FACE.size - 0.5, FACE.size - 0.5);
    for (let i = 0; i < 64; i++) {
      const [x, z] = [((i & 7) - 3.5) * FACE.pitch, ((i >> 3) - 3.5) * FACE.pitch];
      for (const [color, r, off] of [
        ['#a9a7a1', FACE.dot, 0],
        ['#d3d1ca', FACE.dot - 0.14, 0.06],
      ] as const) {
        g.fillStyle = color;
        g.beginPath();
        g.arc(x + off, z + off, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  },
  build(put) {
    put.body(0xefeee9, block(FACE.size, FACE.height, FACE.size, 0, FACE.height / 2, 0, 0.12));
    put.face(FACE.size - 0.24, FACE.size - 0.24, FACE.height);
  },
};

/** The header with the lead's plugs on it, the windows in their sides showing the metal in them. */
const plugged: Smd = {
  x: 0,
  z: HEADER.z,
  print: () => {},
  build(put) {
    const { height } = HEADER;
    const at = IN.map((_, i) => pinX(i, IN.length));
    put.body(0x232427, block(IN.length * PITCH, height, 2.5, 0, height / 2, 0));
    put.body(0x232427, ...at.map((x) => block(PITCH - 0.06, PLUG, 2.5, x, height + PLUG / 2, 0, 0.3)));
    put.metal(...at.map((x) => new THREE.BoxGeometry(1.1, 2.4, 2.54).translate(x, height + 8.6, 0)));
  },
};

const HOLES = [-1, 1].map((side) => [side * (BOARD.half - 2.6), BOARD.z0 + 2.7] as const);
const spec: BoardSpec = {
  x0: -BOARD.half,
  x1: BOARD.half,
  z0: BOARD.z0,
  z1: BOARD.z1,
  color: 'green',
  pins: [],
  desk: DESK,
  corner: 1.6,
  hole: 3,
  holes: HOLES,
  print(p: Print) {
    const { z } = HEADER;
    // Its screw holes have no metal round them.
    rounds(p, PCB_COLORS.green, 2.3, ...HOLES);
    tracks(
      p,
      COPPER,
      0.4,
      ...IN.map((_, i): [number, number][] => [
        [pinX(i, 5), z],
        [pinX(i, 5), z + 5.2],
        [pinX(i, 5) * 1.9, z + 7.4],
      ]),
    );
    IN.forEach((name, i) => letters(p.g, name, p.x(pinX(i, 5)), p.z(z + 3.4), p.mm(1.15), undefined, -Math.PI / 2));
    rounds(p, '#c3c7cc', 0.95, ...IN.map((_, i): [number, number] => [pinX(i, 5), OUT_Z]));
    rounds(p, '#14351f', 0.5, ...IN.map((_, i): [number, number] => [pinX(i, 5), OUT_Z]));
  },
};

/** The way each wire of its lead goes on from the breadboard's edge. */
function ends(pin: number): readonly At[] {
  if (pin === 0)
    return [
      [LANE, 5, BOARD.z0 + 4],
      [LANE, 0.75, BOARD.z0 + 13],
      [LANE, 0.75, BOARD.z1 - 10],
      [LANE + 4, 0.7, OUT_Z - 0.6],
      [-2, 0.7, OUT_Z],
      [0, 0.75, OUT_Z],
    ];
  const x = pinX(pin - 1, 5);
  return [
    [x, PLUGGED + 6, HEADER.z - 4],
    [x, PLUGGED + 2.4, HEADER.z - 0.3],
    [x, PLUGGED - 0.2, HEADER.z],
  ];
}

const TURNED = BOARD.z0 + BOARD.z1;
/** The same for one behind the breadboard. */
function farEnds(pin: number): readonly At[] {
  const under = 0.65;
  if (pin === 0)
    return [
      [2.5 * PITCH, under, BOARD.z0 - 0.5],
      [2.5 * PITCH, under, BOARD.z0 + 3],
    ];
  const [x, z] = [-pinX(pin - 1, 5), TURNED - HEADER.z];
  return [
    [x, under, BOARD.z0 - 0.5],
    [x, under, BOARD.z0 + 6],
    [x, under, BOARD.z1 - 6],
    [x, under + 0.6, BOARD.z1 + 1.5],
    [x, 9, BOARD.z1 + 6],
    [x, PLUGGED + 3.4, z + 4],
    [x, PLUGGED + 3, z + 0.6],
    [x, PLUGGED - 0.2, z],
  ];
}

const RED = new THREE.Color(0xff2413);

/** Its LEDs as they shine: a picture of 8 × 8 levels, each drawn as a round dot. */
function dots(): Live {
  const levels = new Uint8Array(64);
  const texture = new THREE.DataTexture(levels, 8, 8, THREE.RedFormat);
  const uniforms = { uDots: { value: texture }, uLevel: { value: 0 }, uRed: { value: RED } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      void main() {
        vAt = uv * 8.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDots;
      uniform float uLevel;
      uniform vec3 uRed;
      varying vec2 vAt;
      float at(vec2 cell) {
        return cell.x < 0.0 || cell.x > 7.0 || cell.y < 0.0 || cell.y > 7.0 ? 0.0 : texelFetch(uDots, ivec2(cell), 0).r;
      }
      void main() {
        vec2 cell = floor(vAt);
        float d = length(vAt - cell - 0.5) * ${FACE.pitch.toFixed(1)};
        float edge = max(fwidth(d), 0.05);
        float spot = 1.0 - smoothstep(${(FACE.dot + 0.1).toFixed(2)} - edge, ${(FACE.dot + 0.1).toFixed(2)}, d);
        float on = at(cell) * uLevel;
        // What the lit ones throw on the black round them.
        float glow = 0.0;
        for (int i = -1; i <= 1; i++)
          for (int j = -1; j <= 1; j++) {
            vec2 near = cell + vec2(float(i), float(j));
            vec2 off = vAt - near - 0.5;
            glow += at(near) * exp(-2.6 * dot(off, off));
          }
        glow *= uLevel;
        vec3 lit = mix(uRed, vec3(1.0, 0.62, 0.5), 0.6 * exp(-1.1 * d * d) * on) * (0.25 + 0.95 * on);
        float cover = spot * smoothstep(0.0, 0.3, on);
        gl_FragColor = vec4(lit * cover + uRed * glow * mix(0.16, 0.03, spot) * (1.0 - cover), cover);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    toneMapped: false,
  });
  const geometry = new THREE.PlaneGeometry(FACE.size, FACE.size).rotateX(-Math.PI / 2).translate(0, SHINES, FACE.z);
  // Its first row is at the back.
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  const object = new THREE.Mesh(geometry, material);
  object.renderOrder = 6;
  object.visible = false;
  /** How many are lit in each quarter. */
  const quarters = [0, 0, 0, 0];
  let [shown, seq] = [null as Max7219 | null, -1];
  return {
    object,
    update({ state }) {
      const m = state as Max7219 | null;
      if (m === shown && (!m || m.seq === seq)) return false;
      const was = object.visible;
      [shown, seq] = [m, m?.seq ?? -1];
      quarters.fill(0);
      object.visible = false;
      if (m)
        for (let i = 0; i < 64; i++) {
          const on = (m.rows[i >> 3] >> (7 - (i & 7))) & 1;
          levels[i] = on * 255;
          if (!on) continue;
          object.visible = true;
          quarters[(i >> 5) * 2 + ((i >> 2) & 1)]++;
        }
      texture.needsUpdate = true;
      uniforms.uLevel.value = m?.level ?? 0;
      return was || object.visible;
    },
    lights: () =>
      quarters.flatMap((n, k): SpillLight[] =>
        n && object.visible
          ? [
              {
                at: new THREE.Vector3(k & 1 ? 8 : -8, SHINES + 3, FACE.z + (k > 1 ? 8 : -8)),
                color: RED.clone().multiplyScalar((n / 16) * uniforms.uLevel.value),
                reach: 100,
                clear: 13,
              },
            ]
          : [],
      ),
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

const shapes = populated(spec, [
  chip([0, BOARD.z0 + 11.3], {
    length: 31.6,
    width: 6.6,
    height: 4.2,
    span: 8.4,
    pitch: PITCH,
    legs: [row(12), row(12)],
    leg: 1.1,
    marks: ['MAX7219'],
    mark: 1.7,
    dot: true,
  }),
  matrix,
  plugged,
  joint([0, OUT_Z, 0], 0.7),
]);
const rooms: Room[] = [
  { x0: spec.x0, x1: spec.x1, z0: spec.z0, z1: spec.z1, top: SHINES },
  {
    x0: (-IN.length * PITCH) / 2,
    x1: (IN.length * PITCH) / 2,
    z0: HEADER.z - 1.3,
    z1: HEADER.z + 1.3,
    top: PLUGGED,
  },
];

/** `turned`: its header has the pins the other way round, seen from the breadboard. */
const lead = (ends: (pin: number) => readonly At[], turned: boolean): NonNullable<ModuleModel['lead']> => ({
  rooms: [plugRoom(6)],
  shapes: (lie): Shape[] => [
    ...plugs(6, 1),
    wires('leads-wires', () =>
      WIRES.map((color, i) => ({
        color,
        radius: 0.6,
        path: leadPath(
          lie,
          [pinX(lie.crossed ? 5 - i : i, 6), PLUG, 0],
          ends(i),
          lie.crossed === turned ? 0 : i * CROSSING,
        ),
      })),
    ),
  ],
});

export const MATRIX: ModuleModel = {
  shapes,
  // The lane of the wire from DOUT.
  rooms: [...rooms, { x0: LANE - 0.8, x1: spec.x0, z0: spec.z0, z1: spec.z1, top: 3 }],
  lead: lead(ends, false),
  live: dots,
  far: {
    shapes: turnedShapes(shapes, TURNED),
    rooms: [
      ...turnedRooms(rooms, TURNED),
      // Where the others come up at the back.
      { x0: -PITCH * 2 - 0.6, x1: PITCH * 2 + 0.6, z0: spec.z1, z1: spec.z1 + 7, top: PLUGGED },
    ],
    lead: lead(farEnds, true),
    live: () => turnedLive(dots(), TURNED),
  },
};
