// What modules are drawn with: a small circuit board with what's printed on it, standing on its header pins.
//
// A module is drawn in a frame of its own, in mm: pin 1 at the left of a row of pins along x, which is at z = 0,
// the board reaching out towards +z, and y up from the breadboard's surface. As it's put down, its pins are at
// the back and it reads the right way up.

import * as THREE from 'three';
import { PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import type { SpillLight } from '../grounding';
import { epoxyMaterial, tinMaterial } from '../materials';
import { block, HOLE_DEPTH, mergeGeometries } from '../solids';
import { canvas2d, speckle, toTexture } from '../textures';

/** A piece of a module that never changes, drawn together with every copy of it on the desk. */
export interface Shape {
  /** Its name within the module. */
  name: string;
  geometry: () => THREE.BufferGeometry;
  material: THREE.Material | (() => THREE.Material);
}

/** A block of room a module takes up, mm: wires go round it, and nothing else goes there. */
export interface Room {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  top: number;
  /** Where it starts; wires pass under what's higher. The breadboard's surface if not said. */
  bottom?: number;
}

/** What's going on in a module, for drawing it. */
export interface Going {
  /** What its model keeps (sim/modules/), or null while it has no power. */
  state: object | null;
  /** What it was set to notice (`Sense`), the usual where nobody has set it. */
  around: Readonly<Record<string, number>>;
  /** What each LED of its own is giving (`ChipModel.leds`), averaged over the frame. */
  lights: readonly { brightness: number; current: number }[];
  /** Its controls being pressed, by name. */
  pressed: ReadonlySet<string>;
}

/** The part of a module that moves, shows or lights up: one for each on the desk, in the module's own frame. */
export interface Live {
  readonly object: THREE.Object3D;
  /** Brings it up to date; true if it looks any different. Called every frame, so it's to be quick when nothing has. */
  update(now: Going): boolean;
  /** The light it throws on what's round it, in the module's own frame. */
  lights?(): SpillLight[];
  dispose(): void;
}

export interface ModuleModel {
  shapes: readonly Shape[];
  rooms: readonly Room[];
  /** What can be pressed on it, by the name its chip knows it by (`ChipIO.pressed`): held down while the mouse is. */
  controls?: readonly { name: string; room: Room }[];
  live?: () => Live;
}

/** How high a module's circuit board stands on its header's plastic, and how thick it is, mm. */
export const SPACER = 2.5;
export const PCB = 1.6;
export const PCB_TOP = SPACER + PCB;

export const pinX = (i: number, pins: number): number => (i - (pins - 1) / 2) * PITCH;

export const PCB_COLORS = {
  blue: '#1f4c86',
  green: '#1d6b3c',
  black: '#1d1f22',
  red: '#a8302b',
  purple: '#4b2d73',
  white: '#e9e8e4',
} as const;

const SILK = '#eef2f6';
const plains = new Map<string, THREE.Material>();
/** A plain material by its colour, one for all that use it. */
export function plain(color: number | string, roughness = 0.5, metalness = 0): THREE.Material {
  const key = `${color}|${roughness}|${metalness}`;
  let m = plains.get(key);
  if (!m) plains.set(key, (m = new THREE.MeshStandardMaterial({ color, roughness, metalness })));
  return m;
}

/** Draws on a board's top: `x` and `z` are the module's mm made into the picture's pixels, `mm` a length. */
export interface Print {
  g: CanvasRenderingContext2D;
  x(mm: number): number;
  z(mm: number): number;
  mm(length: number): number;
  /** White lettering, `size` mm tall, its middle at x, z. */
  text(words: string, x: number, z: number, size?: number, turn?: number): void;
  /** A white line round a box, as printed round where a part goes. */
  outline(x0: number, z0: number, x1: number, z1: number, width?: number): void;
}

export interface BoardSpec {
  /** Its edges, mm. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  color: keyof typeof PCB_COLORS;
  /** Its header: the names printed by the pins, in order, and on which side of them. */
  pins: readonly string[];
  names?: 'below' | 'above' | 'none';
  /** Screw holes: where, and how big across. */
  holes?: readonly (readonly [number, number])[];
  hole?: number;
  corner?: number;
  print?(p: Print): void;
}

/** Pixels per mm of what's printed. */
const PX = 24;

/** A circuit board on its header: board, print, header and pins. */
export function board(spec: BoardSpec): Shape[] {
  const { x0, x1, z0, z1, pins, holes = [], hole = 2.6, corner = 0.8 } = spec;
  const [w, d] = [x1 - x0, z1 - z0];
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  const outline = (): THREE.Shape => {
    const s = new THREE.Shape();
    const r = Math.min(corner, w / 2, d / 2);
    s.moveTo(x0 + r, -z0);
    s.lineTo(x1 - r, -z0).quadraticCurveTo(x1, -z0, x1, -z0 - r);
    s.lineTo(x1, -z1 + r).quadraticCurveTo(x1, -z1, x1 - r, -z1);
    s.lineTo(x0 + r, -z1).quadraticCurveTo(x0, -z1, x0, -z1 + r);
    s.lineTo(x0, -z0 - r).quadraticCurveTo(x0, -z0, x0 + r, -z0);
    for (const [x, z] of holes) s.holes.push(new THREE.Path().absellipse(x, -z, hole / 2, hole / 2, 0, Math.PI * 2));
    return s;
  };
  const printed = (): THREE.Material => {
    const [canvas, g] = canvas2d(w * PX, d * PX);
    const p: Print = {
      g,
      x: (mm) => (mm - x0) * PX,
      z: (mm) => (mm - z0) * PX,
      mm: (length) => length * PX,
      text(words, x, z, size = 1.2, turn = 0) {
        g.save();
        g.translate(p.x(x), p.z(z));
        g.rotate(turn);
        g.fillStyle = spec.color === 'white' ? '#26282b' : SILK;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = canvasFont('label', 600, size * 1.35 * PX);
        g.fillText(words, 0, 0);
        g.restore();
      },
      outline(ax, az, bx, bz, width = 0.16) {
        g.strokeStyle = SILK;
        g.lineWidth = width * PX;
        g.strokeRect(p.x(ax), p.z(az), (bx - ax) * PX, (bz - az) * PX);
      },
    };
    g.fillStyle = PCB_COLORS[spec.color];
    g.fillRect(0, 0, canvas.width, canvas.height);
    speckle(g, canvas.width, canvas.height, w * d * 1.6, 'rgba(0, 0, 0, 0.16)', 'rgba(255, 255, 255, 0.05)');
    for (const [x, z] of holes) {
      g.fillStyle = '#c9ccd1';
      g.beginPath();
      g.arc(p.x(x), p.z(z), (hole / 2 + 0.7) * PX, 0, Math.PI * 2);
      g.fill();
    }
    if (spec.names !== 'none')
      pins.forEach((name, i) => p.text(name, pinX(i, pins.length), spec.names === 'above' ? -2.1 : 2.1, 1));
    spec.print?.(p);
    return new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.4 });
  };
  return [
    {
      name: 'pcb',
      material: plain(PCB_COLORS[spec.color], 0.4),
      geometry: () =>
        new THREE.ExtrudeGeometry(outline(), { depth: PCB, bevelEnabled: false, curveSegments: 10 })
          .rotateX(-Math.PI / 2)
          .translate(0, SPACER, 0),
    },
    {
      name: 'print',
      material: once(printed),
      geometry: () => {
        const top = new THREE.ShapeGeometry(outline(), 10).rotateX(-Math.PI / 2).translate(0, PCB_TOP + 0.015, 0);
        // The picture goes across the whole board, whatever its outline.
        const [at, uv] = [top.getAttribute('position'), top.getAttribute('uv')];
        for (let i = 0; i < uv.count; i++) uv.setXY(i, (at.getX(i) - cx) / w + 0.5, 0.5 - (at.getZ(i) - cz) / d);
        return top;
      },
    },
    ...header(pins.length),
  ];
}

/** A row of header pins at z = 0, soldered through a board standing on them. */
export function header(pins: number): Shape[] {
  return [
    { name: 'header', material: epoxyMaterial, geometry: () => block(pins * PITCH, SPACER, 2.5, 0, SPACER / 2, 0) },
    {
      name: 'pins',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          Array.from({ length: pins }, (_, i) => [
            block(0.64, PCB_TOP + HOLE_DEPTH + 0.8, 0.64, pinX(i, pins), (PCB_TOP + 0.8 - HOLE_DEPTH) / 2, 0),
            new THREE.SphereGeometry(0.75, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)
              .scale(1, 0.6, 1)
              .translate(pinX(i, pins), PCB_TOP, 0),
          ]).flat(),
        )!,
    },
  ];
}

/** The room a board and its header take: wires pass under the board, but not through the header. */
export const boardRooms = (spec: Pick<BoardSpec, 'x0' | 'x1' | 'z0' | 'z1' | 'pins'>, top: number): Room[] => [
  { x0: spec.x0, x1: spec.x1, z0: spec.z0, z1: spec.z1, top, bottom: SPACER },
  { x0: (-spec.pins.length * PITCH) / 2, x1: (spec.pins.length * PITCH) / 2, z0: -1.25, z1: 1.25, top: SPACER },
];

/** Makes something the first time it's asked for. */
export function once<T>(make: () => T): () => T {
  let made: T | undefined;
  return () => (made ??= make());
}

/**
 * A lit screen: a picture of `w` × `h` dots on a pane `width` × `depth` mm lying at `at`, its first row at the back
 * and its first dot at the left. `draw` fills in the colours, four bytes a dot, and says how bright it is.
 */
export function screen(spec: {
  w: number;
  h: number;
  width: number;
  depth: number;
  at: readonly [number, number, number];
  /** What it's showing, as something that changes whenever the picture does; null for a dark screen. */
  seq(now: Going): string | null;
  draw(now: Going, rgba: Uint8Array): number;
  /** Whether its light reaches what's round it. */
  spills?: boolean;
}): Live {
  const { w, h, width, depth, at } = spec;
  const data = new Uint8Array(w * h * 4);
  const texture = new THREE.DataTexture(data, w, h);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearFilter;
  const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
  const geometry = new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2).translate(...at);
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  const object = new THREE.Mesh(geometry, material);
  object.visible = false;
  let shown: string | null = null;
  const light = new THREE.Color(0);
  return {
    object,
    update(now) {
      const seq = spec.seq(now);
      if (seq === shown) return false;
      shown = seq;
      object.visible = seq !== null;
      light.setScalar(0);
      if (seq === null) return true;
      const level = spec.draw(now, data);
      texture.needsUpdate = true;
      material.color.setScalar(level);
      // How it looks from afar, from a sprinkling of its dots.
      let n = 0;
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4 * 7, n++) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
      light.setRGB(sum[0] / n / 255, sum[1] / n / 255, sum[2] / n / 255, THREE.SRGBColorSpace).multiplyScalar(level);
      return true;
    },
    lights: () =>
      spec.spills === false || light.r + light.g + light.b < 0.02
        ? []
        : [{ at: new THREE.Vector3(at[0], at[1] + 4, at[2]), color: light.clone(), reach: 60 }],
    dispose() {
      geometry.dispose();
      texture.dispose();
      material.dispose();
    },
  };
}
