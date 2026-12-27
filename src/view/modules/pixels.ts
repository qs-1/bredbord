// WS2812 LEDs on black boards, lying on the desk beside the breadboard: a stick of 8, a ring of 16, a panel of 8 × 8 and
// a strip of 30. Each LED is a white block with a round window, and behind it the chip that drives it and three specks of
// light.

import * as THREE from 'three';
import type { Pixels } from '../../engine/sim/modules/pixels';
import { flatHaloMaterial } from '../glow';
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
  type Lie,
  type Live,
  type ModuleModel,
  type Print,
  type Shape,
} from './kit';
import { capacitor, joint, populated, rounds, tracks, type Smd } from './smd';

/** The LED's package, mm: its block, and the window in the top of it. */
const LED = { size: 5, height: 1.55, window: 1.85 };
/** How high the underside of the boards is, on their solder. */
const DESK = 1.3;
const TOP = DESK + PCB;
/** Where the light comes out. */
const SHINES = TOP + LED.height + 0.03;
/** GND, DIN, VCC and DOUT. */
const WIRES = [WIRE_HEX.black, WIRE_HEX.green, WIRE_HEX.red, WIRE_HEX.yellow];
const COPPER = '#2c2f33';
/** How much higher than the one before a wire goes where they cross. */
const CROSSING = 3;

/** Where an LED is, and how far it's turned, in quarter turns clockwise. */
interface Place {
  x: number;
  z: number;
  turn: number;
}

const pixel = ({ x, z, turn }: Place): Smd => ({
  x,
  z,
  turn,
  print(g) {
    const round = (color: string, r: number, cx = 0, cz = 0): void => {
      g.fillStyle = color;
      g.beginPath();
      g.arc(cx, cz, r, 0, Math.PI * 2);
      g.fill();
    };
    const half = LED.size / 2;
    g.fillStyle = '#c3c7cc';
    for (const side of [-1, 1])
      for (const at of [-1.6, 1.6]) g.fillRect(side * (half + 0.3) - 0.65, at - 0.55, 1.3, 1.1);
    g.fillStyle = '#f2f0ea';
    g.fillRect(-half, -half, LED.size, LED.size);
    round('#c9c4b8', LED.window);
    round('#ded9cd', LED.window - 0.16, 0.05, 0.06);
    // The metal it all sits on, in three pieces with gaps between.
    g.strokeStyle = '#b3ab99';
    g.lineWidth = 0.16;
    g.beginPath();
    g.moveTo(-1.55, 0.62);
    g.lineTo(1.55, 0.62);
    g.moveTo(0.35, 0.62);
    g.lineTo(0.35, 1.6);
    g.stroke();
    g.fillStyle = '#4b3a2a';
    g.fillRect(-0.62, -0.5, 0.86, 0.66);
    g.fillStyle = '#8a6a3c';
    g.fillRect(-0.5, -0.4, 0.3, 0.2);
    for (const [cx, cz, color] of [
      [0.62, -0.5, '#a8583a'],
      [0.75, 0.05, '#8fa08c'],
      [-0.3, 1.05, '#8d98a8'],
    ] as const) {
      g.fillStyle = color;
      g.fillRect(cx - 0.13, cz - 0.13, 0.26, 0.26);
    }
    // The corner that says which way round it is.
    g.fillStyle = '#d5d1c6';
    g.beginPath();
    g.moveTo(half, half);
    g.lineTo(half - 0.75, half);
    g.lineTo(half, half - 0.75);
    g.fill();
  },
  build(put) {
    const { size, height } = LED;
    put.body(0xf2f0ea, block(size, height, size, 0, height / 2, 0, 0.14));
    put.face(size - 0.28, size - 0.28, height);
    put.metal(
      ...[-1, 1].flatMap((side) =>
        [-1.6, 1.6].flatMap((at) => [
          block(0.7, 0.16, 0.95, side * (size / 2 + 0.25), 0.08, at),
          block(0.14, 0.75, 0.95, side * (size / 2 + 0.05), 0.4, at),
        ]),
      ),
    );
  },
});

/** Colours as they're seen: how much of each there is, and how bright it looks, as an LED at a tenth isn't a tenth as bright to the eye. */
function seen(p: Pixels, i: number, into: THREE.Color): THREE.Color {
  const [red, others] = p.dim;
  const [r, g, b] = [0, 1, 2].map((c) => (p.colors[i * 3 + c] / 255) * (c ? others : red));
  const most = Math.max(r, g, b);
  return most > 0 ? into.setRGB(r, g, b).multiplyScalar(most ** 0.5 / most) : into.setRGB(0, 0, 0);
}

/**
 * The light in the windows. Looking into one it's white-hot in the middle whatever its colour, and the white plastic
 * round it glows too.
 */
const light = new THREE.ShaderMaterial({
  vertexShader: /* glsl */ `
    varying vec2 vAt;
    varying vec3 vColor;
    void main() {
      vAt = (uv - 0.5) * ${(LED.size + 0.6).toFixed(2)};
      vColor = instanceColor;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    varying vec2 vAt;
    varying vec3 vColor;
    void main() {
      float level = max(vColor.r, max(vColor.g, vColor.b));
      if (level < 0.004) discard;
      vec3 hue = vColor / level;
      float d = length(vAt);
      float window = 1.0 - smoothstep(${(LED.window - 0.12).toFixed(2)}, ${(LED.window + 0.05).toFixed(2)}, d);
      vec3 inside = mix(hue, vec3(1.0), 0.8 * exp(-0.9 * d * d) * (0.35 + 0.65 * level)) * (0.9 + 0.3 * level);
      // A dim one lets what's behind the window show.
      float cover = smoothstep(0.0, 0.45, level);
      // The plastic: brightest by the window, and nothing past its edge.
      vec2 e = abs(vAt);
      float on = 1.0 - smoothstep(${(LED.size / 2 - 0.12).toFixed(2)}, ${(LED.size / 2 + 0.02).toFixed(2)}, max(e.x, e.y));
      float lit = on * level * (0.25 + 0.55 * exp(-1.1 * max(0.0, d - ${LED.window.toFixed(2)})));
      gl_FragColor = vec4(mix(hue * 0.7 * lit, inside * cover, window), mix(0.8 * lit, cover, window));
      #include <colorspace_fragment>
    }`,
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  toneMapped: false,
});

/**
 * The LEDs lit. `top` is the height of the board they're on; `beside`, for many of them close together, is how far
 * apart the lights they throw on the desk are, each that of the LEDs round it.
 */
function shining(places: readonly Place[], top = TOP, beside = 0): Live {
  const n = places.length;
  const shines = top + LED.height + 0.03;
  const near = new Map<string, number[]>();
  places.forEach(({ x, z }, i) => {
    const key = beside ? `${Math.floor(x / beside)} ${Math.floor(z / beside)}` : `${i}`;
    near.set(key, [...(near.get(key) ?? []), i]);
  });
  const throwing = [...near.values()].map((leds) => {
    const at = new THREE.Vector3(0, shines + 1.4, 0);
    for (const i of leds) at.add(new THREE.Vector3(places[i].x, 0, places[i].z).divideScalar(leds.length));
    return { at, leds };
  });
  const windows = new THREE.PlaneGeometry(LED.size + 0.6, LED.size + 0.6).rotateX(-Math.PI / 2);
  const halo = new THREE.PlaneGeometry(1, 1);
  const [lit, glow] = [new THREE.InstancedMesh(windows, light, n), new THREE.InstancedMesh(halo, flatHaloMaterial, n)];
  const colors = places.map(() => new THREE.Color(0));
  const spot = new THREE.Object3D();
  const tint = new THREE.Color();
  places.forEach(({ x, z, turn }, i) => {
    spot.position.set(x, shines, z);
    spot.rotation.y = (-turn * Math.PI) / 2;
    spot.scale.setScalar(1);
    spot.updateMatrix();
    lit.setMatrixAt(i, spot.matrix);
    spot.position.y += 0.4;
    spot.rotation.y = 0;
    spot.scale.setScalar(13);
    spot.updateMatrix();
    glow.setMatrixAt(i, spot.matrix);
    lit.setColorAt(i, colors[i]);
    glow.setColorAt(i, colors[i]);
  });
  // Billboards reach out of their own bounds.
  glow.frustumCulled = false;
  [lit.renderOrder, glow.renderOrder] = [6, 7];
  const object = new THREE.Group().add(lit, glow);
  object.visible = false;
  let [shown, dim] = [null as Pixels | null, 0];
  let seq = -1;
  return {
    object,
    update({ state }) {
      const p = state as Pixels | null;
      if (p === shown && (!p || (p.seq === seq && p.dim[1] === dim))) return false;
      const dark = !object.visible;
      shown = p;
      [seq, dim] = [p?.seq ?? -1, p?.dim[1] ?? 0];
      object.visible = false;
      for (let i = 0; i < n; i++) {
        if (p) seen(p, i, colors[i]);
        else colors[i].setRGB(0, 0, 0);
        const { r, g, b } = colors[i];
        if (r + g + b > 0) object.visible = true;
        lit.setColorAt(i, colors[i]);
        glow.setColorAt(i, tint.copy(colors[i]).multiplyScalar(0.3));
      }
      lit.instanceColor!.needsUpdate = glow.instanceColor!.needsUpdate = true;
      return !(dark && !object.visible);
    },
    lights() {
      if (!object.visible) return [];
      return throwing.flatMap(({ at, leds }): SpillLight[] => {
        const color = new THREE.Color(0);
        for (const i of leds) color.add(colors[i]);
        // Their light adds up, but what they share the desk with is each other.
        color.multiplyScalar(1 / Math.sqrt(leds.length));
        return color.r + color.g + color.b > 0.01 ? [{ at: at.clone(), color, reach: 84, clear: 7 }] : [];
      });
    },
    dispose() {
      windows.dispose();
      halo.dispose();
      lit.dispose();
      glow.dispose();
    },
  };
}

/**
 * A lead, each wire from its hole to where `ends` has it soldered. Those are in the order of the pins, but the other
 * way round for one that's `turned`; where the holes don't agree, the wires cross over each other. `rise` is how much
 * higher than usual each goes where they do agree.
 */
const lead = (
  ends: (pin: number) => readonly At[],
  turned: boolean,
  rise: readonly number[] = [0, 0, 0, 0],
): NonNullable<ModuleModel['lead']> => ({
  rooms: [plugRoom(4)],
  shapes: (lie: Lie): Shape[] => [
    ...plugs(4, 1),
    wires('leads-wires', () =>
      WIRES.map((color, i) => ({
        color,
        radius: 0.6,
        path: leadPath(
          lie,
          [pinX(lie.crossed ? 3 - i : i, 4), PLUG, 0],
          ends(i),
          lie.crossed === turned ? rise[i] : i * CROSSING,
        ),
      })),
    ),
  ],
});

// ---- the stick ----

const STICK = { half: 27, z0: 9.5, z1: 19.7, pitch: 6.77 };
const ROW = STICK.z1 - 3.3;
const STICK_LEDS = Array.from({ length: 8 }, (_, i): Place => ({ x: (i - 3.5) * STICK.pitch, z: ROW, turn: 0 }));
const STICK_HOLES = [-2, 2].map((k) => [k * STICK.pitch, STICK.z0 + 2.2] as const);
const stickSpec: BoardSpec = {
  x0: -STICK.half,
  x1: STICK.half,
  z0: STICK.z0,
  z1: STICK.z1,
  color: 'black',
  pins: [],
  desk: DESK,
  corner: 0.25,
  print(p: Print) {
    const back = STICK.z0 + 1.7;
    // Its screw holes have no metal round them.
    rounds(p, PCB_COLORS.black, 2.3, ...STICK_HOLES);
    tracks(
      p,
      COPPER,
      0.3,
      ...STICK_LEDS.map(({ x }): [number, number][] => [
        [x - 1, back],
        [x - 2.2, back + 1.2],
        [x - 2.9, ROW - 1.6],
      ]),
      ...STICK_LEDS.slice(1).map(({ x }): [number, number][] => [
        [x - STICK.pitch + 2.9, ROW + 1.6],
        [x - 2.9, ROW - 1.6],
      ]),
      [
        [-26, STICK.z0 + 0.6],
        [26, STICK.z0 + 0.6],
      ],
    );
  },
  hole: 3,
  holes: STICK_HOLES,
};
// Its pads are underneath at the ends: the wires go in under them. Data comes in at the left, whichever side of the
// breadboard it lies.
const soldered =
  (far: boolean) =>
  (pin: number): readonly At[] => {
    const side = (pin === 3) === far ? -1 : 1;
    const z = STICK.z0 + [2, 4.6, 7.2, 4.6][pin];
    const out = STICK.half + (pin === 3 ? 4 : 3 + pin * 2.4);
    return [
      [side * out, 3.4, z - 5],
      [side * out, 0.75, z - 1.6],
      [side * (STICK.half + 1), 0.7, z],
      [side * (STICK.half - 2.5), 0.7, z],
    ];
  };

const stick = {
  shapes: populated(stickSpec, [
    ...STICK_LEDS.map(pixel),
    ...STICK_LEDS.map(({ x }) => capacitor([x, STICK.z0 + 1.7], '0603')),
  ]),
  rooms: [{ x0: -STICK.half, x1: STICK.half, z0: STICK.z0, z1: STICK.z1, top: SHINES }],
};
const STICK_TURNED = STICK.z0 + STICK.z1;
/** Three of its wires go round one end together. */
const SIDE_BY_SIDE = [0, 2, 4, 0];
export const PIXEL_STICK: ModuleModel = {
  ...stick,
  lead: lead(soldered(false), false, SIDE_BY_SIDE),
  live: () => shining(STICK_LEDS),
  far: {
    shapes: turnedShapes(stick.shapes, STICK_TURNED),
    rooms: turnedRooms(stick.rooms, STICK_TURNED),
    lead: lead(soldered(true), true, SIDE_BY_SIDE),
    live: () => turnedLive(shining(STICK_LEDS), STICK_TURNED),
  },
};

// ---- the ring ----

const RING = { outer: 22.25, inner: 15.9, middle: 9.5 + 22.25 };
/** A place on the ring, `turns` of the way round it clockwise from what's nearest the breadboard. */
const round = (radius: number, turns: number): [x: number, z: number] => [
  radius * Math.sin(turns * 2 * Math.PI),
  RING.middle - radius * Math.cos(turns * 2 * Math.PI),
];
/**
 * A ring, its pads in the gaps between the LEDs nearest the breadboard and its first LED next to DIN. One made to lie
 * behind the breadboard has its pads the other way round, so that its wires don't cross on their way there either.
 */
function ring(behind: boolean): ModuleModel {
  const leds = Array.from({ length: 16 }, (_, i): Place => {
    const turns = i + (behind ? 1 : 0);
    const [x, z] = round(19.05, turns / 16);
    return { x, z, turn: turns / 4 };
  });
  const pads = ['GND', 'DIN', 'VCC', 'DOUT'].map((name, i) => ({ name, turns: ((i - 1.5) / 16) * (behind ? -1 : 1) }));
  const spec: BoardSpec = {
    x0: -RING.outer,
    x1: RING.outer,
    z0: RING.middle - RING.outer,
    z1: RING.middle + RING.outer,
    color: 'black',
    pins: [],
    desk: DESK,
    shape() {
      const s = new THREE.Shape().absarc(0, -RING.middle, RING.outer, 0, Math.PI * 2);
      s.holes.push(new THREE.Path().absarc(0, -RING.middle, RING.inner, 0, Math.PI * 2, true));
      return s;
    },
    print(p: Print) {
      const { g } = p;
      // The supply runs round both edges, and the data from each LED to the next.
      g.strokeStyle = COPPER;
      for (const [radius, width] of [
        [RING.outer - 0.7, 0.7],
        [RING.inner + 0.7, 0.7],
      ]) {
        g.lineWidth = p.mm(width);
        g.beginPath();
        g.arc(p.x(0), p.z(RING.middle), p.mm(radius), 0, Math.PI * 2);
        g.stroke();
      }
      tracks(
        p,
        COPPER,
        0.3,
        ...leds
          .slice(0, 15)
          .map(({ turn }) => [round(17.6, (turn * 4 + 0.4) / 16), round(20.5, (turn * 4 + 0.6) / 16)]),
      );
      // To be read from your side of the desk.
      for (const { name, turns } of pads)
        p.text(name, ...round(17.9, turns), 0.85, turns * 2 * Math.PI + (behind ? Math.PI : 0));
    },
  };
  const { x0, x1, z0, z1 } = spec;
  return {
    shapes: populated(spec, [
      ...leds.map(pixel),
      ...pads.map(({ turns }) => joint([...round(20.4, turns), 0], 0.8)),
      ...Array.from({ length: 12 }, (_, i) => (i + 2.5) / 16).map((turns) =>
        capacitor([...round(19, turns), 1 + turns * 4], '0603'),
      ),
    ]),
    rooms: [{ x0, x1, z0, z1, top: SHINES }],
    lead: lead((pin) => {
      const [x, z] = round(20.4, pads[pin].turns);
      return [
        [x * 1.05, TOP + 8, z - 2.2],
        [x, TOP + 2.4, z - 0.2],
        [x, TOP + 0.3, z],
      ];
    }, behind),
    live: () => shining(leds),
  };
}

export const PIXEL_RING: ModuleModel = { ...ring(false), far: ring(true) };

// ---- the panel ----

/** 65 mm each way, 8.3 between its LEDs. The rows all run the same way, from the corner by DIN. */
const PANEL = { half: 32.5, z0: 9.5, pitch: 8.3 };
const PANEL_MIDDLE = PANEL.z0 + PANEL.half;
const PANEL_LEDS = Array.from({ length: 64 }, (_, i): Place => ({
  x: ((i % 8) - 3.5) * PANEL.pitch,
  z: PANEL_MIDDLE + (Math.floor(i / 8) - 3.5) * PANEL.pitch,
  turn: 0,
}));
/** Its pads: DIN, +5V and GND between its first two rows, and the same out of the far corner, going on. */
const PANEL_PADS = [-1, 1].flatMap((side) =>
  [31.1, 28.4, 25.9].map((x) => [side * x, PANEL_MIDDLE + side * 3 * PANEL.pitch] as const),
);
const panelSpec: BoardSpec = {
  x0: -PANEL.half,
  x1: PANEL.half,
  z0: PANEL.z0,
  z1: PANEL.z0 + 2 * PANEL.half,
  color: 'black',
  pins: [],
  desk: DESK,
  corner: 0.3,
  hole: 2.2,
  holes: [-1, 1].flatMap((side) => [-1, 0, 1].map((k) => [side * 31.1, PANEL_MIDDLE + k * PANEL.pitch] as const)),
  print(p: Print) {
    rounds(p, PCB_COLORS.black, 2, ...panelSpec.holes!);
    tracks(
      p,
      COPPER,
      0.3,
      ...PANEL_LEDS.filter((_, i) => i % 8).map(({ x, z }): [number, number][] => [
        [x - PANEL.pitch + 2.9, z + 1.6],
        [x - 2.9, z - 1.6],
      ]),
      // From the end of a row back to the start of the next.
      ...Array.from({ length: 7 }, (_, i): [number, number][] => {
        const z = PANEL_LEDS[i * 8].z;
        return [
          [31.9, z + 1.6],
          [31.9, z + 3.4],
          [31.3, z + 4],
          [-31.3, z + 4],
          [-31.9, z + 4.6],
          [-31.9, z + PANEL.pitch - 1.6],
        ];
      }),
    );
    p.text('WS2812B-64   RGB LEDS', -2, PANEL_MIDDLE + 3 * PANEL.pitch, 1.4);
  },
};
const panel = {
  shapes: populated(panelSpec, [
    ...PANEL_LEDS.map(pixel),
    ...PANEL_LEDS.filter((_, i) => i % 8 < 7).map(({ x, z }) => capacitor([x + PANEL.pitch / 2, z - 0.6, 1], '0603')),
    ...PANEL_PADS.map(([x, z]) => joint([x, z, 0], 0.6)),
  ]),
  rooms: [{ x0: -PANEL.half, x1: PANEL.half, z0: PANEL.z0, z1: PANEL.z0 + 2 * PANEL.half, top: SHINES }],
};
const PANEL_TURNED = 2 * PANEL_MIDDLE;
/** Its wires go to its pads from below: in under the edge nearest the breadboard, data at the left as you see it. */
const under =
  (far: boolean) =>
  (pin: number): readonly At[] => {
    const x = (far ? -1 : 1) * [-30.6, -28.2, -25.8, 28.2][pin];
    return [
      [x, 3.4, PANEL.z0 - 4],
      [x, 0.75, PANEL.z0 - 0.8],
      [x, 0.68, PANEL.z0 + 3],
    ];
  };
/** Two of them cross the third on their way to the corner. */
const TO_THE_CORNER = [0, 1.5, 3, 0];
const panelLit = (): Live => shining(PANEL_LEDS, TOP, 2 * PANEL.pitch);
export const PIXEL_PANEL: ModuleModel = {
  ...panel,
  lead: lead(under(false), false, TO_THE_CORNER),
  live: panelLit,
  far: {
    shapes: turnedShapes(panel.shapes, PANEL_TURNED),
    rooms: turnedRooms(panel.rooms, PANEL_TURNED),
    lead: lead(under(true), true, TO_THE_CORNER),
    live: () => turnedLive(panelLit(), PANEL_TURNED),
  },
};

// ---- the strip ----

/** Thirty off a reel with 144 to the metre: 12 mm wide, and thin enough to bend. */
const STRIP = { pitch: 1000 / 144, z0: 13.5, width: 12, top: 0.45 };
const STRIP_HALF = (30 * STRIP.pitch) / 2;
const STRIP_ROW = STRIP.z0 + STRIP.width / 2;
/** +5V, the data and GND, across it, at each place it can be cut. */
const STRIP_PADS = [-3.6, 0, 3.6];
/** A strip with its data coming in at the left as you see it, whichever side of the breadboard it lies (`behind`). */
function strip(behind: boolean): ModuleModel {
  const way = behind ? -1 : 1;
  const leds = Array.from({ length: 30 }, (_, i): Place => ({
    x: way * (i - 14.5) * STRIP.pitch,
    z: STRIP_ROW,
    turn: behind ? 2 : 0,
  }));
  const spec: BoardSpec = {
    x0: -STRIP_HALF,
    x1: STRIP_HALF,
    z0: STRIP.z0,
    z1: STRIP.z0 + STRIP.width,
    color: 'black',
    pins: [],
    desk: 0,
    thick: STRIP.top,
    corner: 0.1,
    print(p: Print) {
      const { g } = p;
      for (let i = 0; i <= 30; i++) {
        const x = (i - 15) * STRIP.pitch;
        g.fillStyle = '#c08a4e';
        for (const z of STRIP_PADS) g.fillRect(p.x(x - 0.8), p.z(STRIP_ROW + z - 0.85), p.mm(1.6), p.mm(1.7));
        // Where to cut.
        g.fillStyle = '#e9ecef';
        g.fillRect(p.x(x - 0.05), p.z(STRIP.z0), p.mm(0.1), p.mm(STRIP.width));
      }
      const turn = behind ? Math.PI : 0;
      for (const { x } of leds) {
        p.text('+5V', x - way * 2.2, STRIP_ROW - 3.6, 0.7, turn);
        p.text('GND', x - way * 2.2, STRIP_ROW + 3.6, 0.7, turn);
      }
    },
  };
  const { x0, x1, z0, z1 } = spec;
  return {
    shapes: populated(spec, [
      ...leds.map(pixel),
      ...leds.map(({ x }) => capacitor([x + way * 0.9, STRIP_ROW - 3.9], '0603')),
      ...[-1, 1].flatMap((side) =>
        STRIP_PADS.filter((_, k) => k === 1 || side === -way).map((z) =>
          joint([side * (STRIP_HALF - 0.9), STRIP_ROW + z, 0], 0.62),
        ),
      ),
    ]),
    rooms: [{ x0, x1, z0, z1, top: STRIP.top + LED.height + 0.03 }],
    // Along the desk between it and the breadboard, and round its end: the one nearest the breadboard to the pad
    // furthest from it.
    lead: lead((pin) => {
      const [side, along, pad] = [
        [-1, 5, 2],
        [-1, 7.2, 1],
        [-1, 9.4, 0],
        [1, 7.2, 1],
      ][pin];
      const s = side * way;
      const out = STRIP_HALF + 3 + pad * 2.2;
      const z = STRIP_ROW + STRIP_PADS[pad];
      const from = pinX(behind ? 3 - pin : pin, 4);
      return [
        [from + s * 7, 0.7, along],
        [s * (STRIP_HALF * 0.5), 0.62, along],
        [s * (STRIP_HALF - 3), 0.62, along],
        [s * out, 0.62, along + 2.6],
        [s * out, 0.62, z - 2],
        [s * (out - 2), 0.8, z],
        [s * (STRIP_HALF - 0.9), STRIP.top + 0.75, z],
      ];
    }, behind),
    live: () => shining(leds, STRIP.top, 2 * STRIP.pitch),
  };
}

export const PIXEL_STRIP: ModuleModel = { ...strip(false), far: strip(true) };
