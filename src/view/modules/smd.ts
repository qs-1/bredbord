// The small parts soldered on a module's circuit board: chips, resistors, capacitors, LEDs and bare pads.
//
// Each is said once, by where it is, and drawn twice: as something solid standing on the board, and on the picture
// of the board, where its pads, the line printed round it and what's marked on it go. The tops of the solid ones
// show that same picture, so a board full of parts is three pieces however many there are: plastic, metal and print.

import * as THREE from 'three';
import { canvasFont } from '../../fonts';
import { grounded } from '../grounding';
import { tinMaterial } from '../materials';
import { block, mergeGeometries, turned } from '../solids';
import { board, PCB, SPACER, type BoardSpec, type Live, type Print, type Shape } from './kit';

type Pen = CanvasRenderingContext2D;

export interface Smd {
  /** Where its middle is on the board, mm. */
  x: number;
  z: number;
  /** Quarter turns, clockwise seen from above. */
  turn?: number;
  /** The white box printed round it: its length and width. */
  box?: readonly [number, number];
  /** What's on the board where it goes, in mm from its middle, x along it. */
  print(g: Pen): void;
  /** What stands on the board, y up from it. */
  build(put: Put): void;
}

/** Takes the solid pieces of a part. */
interface Put {
  /** Plastic, ceramic or glass, of a colour. */
  body(color: number, ...pieces: THREE.BufferGeometry[]): void;
  metal(...pieces: THREE.BufferGeometry[]): void;
  /** A flat face at a height showing what `print` drew there. */
  face(length: number, width: number, y: number): void;
}

type At = readonly [x: number, z: number, turn?: number];

export const SILK = '#eef2f6';
const EPOXY = 0x26272a;
const PAD = '#c3c7cc';
const HALF_TURN = Math.PI / 2;

const fill = (g: Pen, color: string, x: number, z: number, w: number, d: number): void => {
  g.fillStyle = color;
  g.fillRect(x - w / 2, z - d / 2, w, d);
};

/** Lettering in mm, its middle at x, z. Set large and shrunk, as text of a pixel or two isn't laid out well. */
export function letters(
  g: Pen,
  words: string,
  x: number,
  z: number,
  size: number,
  color = SILK,
  turn = 0,
  from: CanvasTextAlign = 'center',
): void {
  const big = 40;
  g.save();
  g.translate(x, z);
  g.rotate(turn);
  g.scale(size / big, size / big);
  g.fillStyle = color;
  g.textAlign = from;
  g.textBaseline = 'middle';
  g.font = canvasFont('label', 600, 1.35 * big);
  g.fillText(words, 0, 0.04 * big);
  g.restore();
}

/** A chip with legs down both long sides: SO-16, SO-8, SOT-23. `legs` are the places along each side that have one. */
export function chip(
  [x, z, turn]: At,
  o: {
    length: number;
    width: number;
    height: number;
    /** Out to the tips of the legs. */
    span: number;
    pitch: number;
    legs: readonly [front: readonly number[], back: readonly number[]];
    leg?: number;
    marks?: readonly string[];
    mark?: number;
    dot?: boolean;
    box?: readonly [number, number];
  },
): Smd {
  const { length, width, height, span, pitch, legs, leg = 0.42, marks = [], mark = 1, dot } = o;
  const foot = (span - width) / 2;
  const places = legs.flatMap((side, k) => side.map((at) => [at * pitch, k ? -1 : 1] as const));
  return {
    x,
    z,
    turn,
    box: o.box,
    print(g) {
      for (const [at, side] of places)
        fill(g, PAD, at, side * (width / 2 + foot * 0.62), leg * 1.45, foot * 1.15 + 0.3);
      fill(g, '#242528', 0, 0, length, width);
      if (dot) {
        g.fillStyle = '#131314';
        g.beginPath();
        g.arc(-length / 2 + 0.95, width / 2 - 0.95, 0.42, 0, Math.PI * 2);
        g.fill();
      }
      marks.forEach((line, i) =>
        letters(g, line, 0, (i - (marks.length - 1) / 2) * mark * 1.45, mark, i ? '#9b9da1' : '#c6c8cc'),
      );
    },
    build(put) {
      const seat = 0.12;
      put.body(EPOXY, block(length, height - seat, width, 0, (height + seat) / 2, 0, 0.12));
      put.face(length - 0.24, width - 0.24, height);
      const knee = height * 0.52;
      put.metal(
        ...places.flatMap(([at, side]) => [
          block(leg, 0.16, foot * 0.5, at, knee, side * (width / 2 + foot * 0.2)),
          block(leg, knee, 0.17, at, knee / 2 + 0.05, side * (width / 2 + foot * 0.45)),
          block(leg, 0.2, foot * 0.62, at, 0.1, side * (width / 2 + foot * 0.7)),
        ]),
      );
    },
  };
}

/** Places for `n` legs side by side about the middle. */
export const row = (n: number): number[] => Array.from({ length: n }, (_, i) => i - (n - 1) / 2);

/** A square chip with its contacts under its edges, on the pads that show round it. */
export function flatChip(
  [x, z, turn]: At,
  o: {
    size: number;
    height: number;
    pitch: number;
    sides: number;
    pads: number;
    marks: readonly string[];
    mark?: number;
  },
): Smd {
  const { size, height, pitch, sides, pads, marks, mark = 0.56 } = o;
  const each = [0, 1, 2, 3].flatMap((k) => row(sides).map((i) => [k, i * pitch] as const));
  const out = size / 2 + pads / 2 - 0.1;
  return {
    x,
    z,
    turn,
    print(g) {
      fill(g, '#242528', 0, 0, size, size);
      g.fillStyle = '#5a5c60';
      g.beginPath();
      g.arc(-size / 2 + 0.55, -size / 2 + 0.55, 0.2, 0, Math.PI * 2);
      g.fill();
      marks.forEach((line, i) => letters(g, line, 0, (i - (marks.length - 1) / 2) * mark * 1.54, mark, '#a9abb0'));
    },
    build(put) {
      put.body(EPOXY, block(size, height, size, 0, height / 2, 0, 0.08));
      put.face(size - 0.16, size - 0.16, height);
      put.metal(
        ...each.map(([k, at]) => block(pitch * 0.54, 0.16, pads + 0.2, at, 0.08, out).rotateY((k * Math.PI) / 2)),
        ...each.map(([k, at]) =>
          block(pitch * 0.5, height * 0.45, 0.1, at, height * 0.23, size / 2).rotateY(k * HALF_TURN),
        ),
      );
    },
  };
}

/** A regulator: three legs along its front and a wide tab at its back. `marks` are what's on it. */
export function sot223([x, z, turn]: At, marks: readonly [string, string]): Smd {
  const [length, width, height] = [6.5, 3.5, 1.7];
  return {
    x,
    z,
    turn,
    print(g) {
      for (const i of row(3)) fill(g, PAD, i * 2.3, 2.95, 1.2, 1.9);
      fill(g, PAD, 0, -2.95, 3.5, 1.9);
      fill(g, '#242528', 0, 0, length, width);
      letters(g, marks[0], 0, -0.6, 0.95, '#a9abb0');
      letters(g, marks[1], 0, 0.75, 0.85, '#8d8f94');
    },
    build(put) {
      put.body(EPOXY, block(length, height, width, 0, height / 2 + 0.05, 0, 0.14));
      put.face(length - 0.26, width - 0.26, height + 0.05);
      put.metal(
        ...row(3).flatMap((i) => [
          block(0.75, 0.28, 0.9, i * 2.3, 0.75, 1.95),
          block(0.75, 0.8, 0.26, i * 2.3, 0.4, 2.35),
          block(0.75, 0.22, 1.2, i * 2.3, 0.11, 2.95),
        ]),
        block(3, 0.28, 0.9, 0, 0.75, -1.95),
        block(3, 0.8, 0.26, 0, 0.4, -2.35),
        block(3, 0.22, 1.2, 0, 0.11, -2.95),
      );
    },
  };
}

/** Lengths and widths by their usual names, which are in hundredths of an inch. */
const SIZES = {
  '0402': [1, 0.5],
  '0603': [1.6, 0.8],
  '0805': [2, 1.25],
  '1206': [3.1, 1.6],
  '1812': [4.5, 3.2],
  A: [3.6, 1.7],
} as const;
type Size = keyof typeof SIZES;

/** A part with a contact at each end, soldered down at both. */
function ends(
  [x, z, turn]: At,
  size: Size,
  o: { color: number; top: string; height: number; cap: number; mark?: string; ink?: string; box?: Smd['box'] },
): Smd {
  const [length, width] = SIZES[size];
  const { color, top, height, cap, mark, ink = '#dcdee2', box } = o;
  const middle = length - 2 * cap;
  const pad = size === 'A' ? 0.35 : 0.3 + 0.2 * width;
  return {
    x,
    z,
    turn,
    box,
    print(g) {
      for (const side of [-1, 1]) fill(g, PAD, side * (length / 2 + pad / 2 - cap / 2), 0, pad + cap, width * 1.12);
      fill(g, top, 0, 0, middle, width);
      if (mark) letters(g, mark, 0, 0, width * 0.56, ink);
    },
    build(put) {
      put.body(color, block(middle, height, width, 0, height / 2, 0));
      put.face(middle, width - 0.06, height);
      put.metal(
        ...[-1, 1].flatMap((side) => [
          block(cap, height + 0.03, width + 0.03, side * (length / 2 - cap / 2), height / 2 + 0.015, 0),
          // The solder drawn up its end.
          wedge(pad, Math.min(0.75, height * 0.72), width * 1.02, side).translate((side * length) / 2, 0.02, 0),
        ]),
      );
    },
  };
}

/** A fillet of solder: `reach` out along x from the end it climbs, to `height` there. */
function wedge(reach: number, height: number, width: number, side: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0)
    .lineTo(reach, 0)
    .quadraticCurveTo(reach * 0.28, height * 0.2, 0, height);
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false, curveSegments: 3 }).translate(
    0,
    0,
    -width / 2,
  );
  return side > 0 ? g : g.rotateY(Math.PI);
}

/** How long the metal at a resistor's ends is. */
const CAPS: Readonly<Record<Size, number>> = {
  '0402': 0.22,
  '0603': 0.28,
  '0805': 0.4,
  '1206': 0.4,
  '1812': 0.4,
  A: 0.4,
};
export const resistor = (at: At, size: Size, mark: string, box?: Smd['box']): Smd =>
  ends(at, size, { color: 0x1d1e21, top: '#1b1c1f', height: size === '0402' ? 0.35 : 0.5, cap: CAPS[size], mark, box });
export const capacitor = (at: At, size: Size, box?: Smd['box'], color = '#b48d5f'): Smd =>
  ends(at, size, {
    color: new THREE.Color(color).getHex(),
    top: color,
    height: size === '0402' ? 0.5 : size === '0603' ? 0.8 : 1,
    cap: size === '0402' ? 0.24 : size === '0603' ? 0.35 : 0.5,
    box,
  });
/** An unlit LED: a white body and the clear plastic over its middle. What lights is `lamp`. */
export const led = (at: At, size: Size, box?: Smd['box']): Smd =>
  // Duller than a lens in the light would be, so that one that's lit can be told from one that isn't.
  ends(at, size, { color: 0xb9b4a0, top: '#beb8a0', height: 0.62, cap: 0.3, box });
/** The moulded block of a tantalum capacitor, with a band at its + end. */
export const tantalum = (at: At, mark: string): Smd =>
  ends(at, 'A', { color: 0x2a2a2c, top: '#29292b', height: 1.5, cap: 0.16, mark, ink: '#a7a9ad' });

/** A ceramic resonator, which is a crystal and its two capacitors in one: a contact at each end and one across its middle. */
export function resonator([x, z, turn]: At): Smd {
  const [length, width, height] = [3.2, 1.3, 0.8];
  return {
    x,
    z,
    turn,
    print(g) {
      for (const i of row(3)) fill(g, PAD, i * 1.2, 0, 0.6, 1.9);
      fill(g, '#cfc8b6', 0, 0, length, width);
    },
    build(put) {
      put.body(0xcfc8b6, block(length, height, width, 0, height / 2, 0));
      put.metal(...row(3).map((i) => block(0.4, height + 0.03, width + 0.03, i * 1.2, (height + 0.03) / 2, 0)));
    },
  };
}

/** Four resistors in one, with a contact at each end of each. */
export function pack([x, z, turn]: At, mark: string, box?: Smd['box']): Smd {
  const places = row(4).flatMap((i) => [-1, 1].map((side) => [i * 0.8, side] as const));
  return {
    x,
    z,
    turn,
    box,
    print(g) {
      for (const [at, side] of places) fill(g, PAD, at, side * 0.95, 0.44, 0.9);
      fill(g, '#1b1c1f', 0, 0, 3.2, 1.3);
      letters(g, mark, 0, 0, 0.8, '#dcdee2');
    },
    build(put) {
      put.body(0x1d1e21, block(3.2, 0.5, 1.5, 0, 0.25, 0));
      put.face(3.1, 1.2, 0.5);
      put.metal(...places.map(([at, side]) => block(0.44, 0.46, 0.55, at, 0.23, side * 0.88)));
    },
  };
}

/** A little glass diode lying on its side, its band towards -x. */
export function glassDiode([x, z, turn]: At, box?: Smd['box']): Smd {
  const along = (g: THREE.BufferGeometry, at: number): THREE.BufferGeometry =>
    g.rotateZ(HALF_TURN).translate(at, 0.76, 0);
  const tube = (radius: number, length: number): THREE.BufferGeometry =>
    new THREE.CylinderGeometry(radius, radius, length, 14);
  return {
    x,
    z,
    turn,
    box,
    print(g) {
      for (const side of [-1, 1]) fill(g, PAD, side * 1.75, 0, 1.1, 1.7);
    },
    build(put) {
      put.body(0xb8441f, along(tube(0.68, 2.6), 0));
      put.body(0x1a1a1c, along(tube(0.7, 0.5), -0.75));
      put.metal(
        ...[-1, 1].flatMap((side) => [
          along(tube(0.76, 0.5), side * 1.5),
          wedge(0.45, 0.8, 1.3, side).translate(side * 1.75, 0.02, 0),
        ]),
      );
    },
  };
}

/** Bare pads in a row along x, for a blob of solder to join: `gone` is how far apart, `w` × `d` each. */
export function pads([x, z, turn]: At, n: number, gone: number, w: number, d: number, box?: Smd['box']): Smd {
  return {
    x,
    z,
    turn,
    box,
    print(g) {
      for (const i of row(n)) fill(g, '#aeb3b9', i * gone, 0, w, d);
    },
    build(put) {
      put.metal(...row(n).map((i) => block(w, 0.06, d, i * gone, 0.03, 0)));
    },
  };
}

/** A lump of solder where a leg comes through from the other side. */
export function joint([x, z]: At, radius = 0.85): Smd {
  return {
    x,
    z,
    print(g) {
      g.fillStyle = PAD;
      g.beginPath();
      g.arc(0, 0, radius + 0.25, 0, Math.PI * 2);
      g.fill();
    },
    build(put) {
      put.metal(
        turned(
          [
            [radius + 0.12, 0],
            [radius * 0.72, 0.3],
            [radius * 0.4, 0.75],
            [0.001, 0.95],
          ],
          14,
        ),
      );
    },
  };
}

/** Everything on the picture of the board: each part's pads and markings, and the box printed round it. */
function printSmds(p: Print, parts: readonly Smd[]): void {
  const { g } = p;
  for (const part of parts) {
    g.save();
    g.translate(p.x(part.x), p.z(part.z));
    g.rotate((part.turn ?? 0) * HALF_TURN);
    g.scale(p.mm(1), p.mm(1));
    if (part.box) {
      const [w, d] = part.box;
      g.strokeStyle = SILK;
      g.lineWidth = 0.16;
      g.strokeRect(-w / 2, -d / 2, w, d);
    }
    part.print(g);
    g.restore();
  }
}

const tinted = (g: THREE.BufferGeometry, color: number): THREE.BufferGeometry => {
  const { r, g: green, b } = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([r, green, b], i * 3);
  return g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
};

const bodies = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42 });

/** A board with what's on it. `print` draws first, so its tracks go under the parts' pads. */
export function populated(spec: BoardSpec, parts: readonly Smd[]): Shape[] {
  const { x0, x1, z0, z1, desk = SPACER, thick = PCB } = spec;
  const shapes = board({
    ...spec,
    print(p) {
      spec.print?.(p);
      printSmds(p, parts);
    },
  });
  const collect = (which: 'body' | 'metal' | 'face'): THREE.BufferGeometry => {
    const out: THREE.BufferGeometry[] = [];
    for (const part of parts) {
      const place = (g: THREE.BufferGeometry): void =>
        void out.push(g.rotateY(-(part.turn ?? 0) * HALF_TURN).translate(part.x, desk + thick, part.z));
      part.build({
        body: (color, ...pieces) => which === 'body' && pieces.forEach((g) => place(tinted(g, color))),
        metal: (...pieces) => which === 'metal' && pieces.forEach(place),
        face: (length, width, y) =>
          which === 'face' &&
          place(new THREE.PlaneGeometry(length, width).rotateX(-HALF_TURN).translate(0, y + 0.012, 0)),
      });
    }
    if (!out.length) return new THREE.BufferGeometry();
    const g = mergeGeometries(out)!;
    if (which !== 'face') return g;
    const [at, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (at.getX(i) - x0) / (x1 - x0), 1 - (at.getZ(i) - z0) / (z1 - z0));
    return g;
  };
  // What lies on the desk is shaded as things there are.
  const lies = spec.desk !== undefined;
  return [
    ...shapes.map((s) => (s.name === 'pcb' && thick > 0.5 ? { ...s, material: lies ? LYING.edge : EDGE } : s)),
    { name: 'smd-bodies', material: lies ? LYING.bodies : bodies, geometry: () => collect('body') },
    { name: 'smd-metal', material: lies ? LYING.metal : tinMaterial, geometry: () => collect('metal') },
    { name: 'smd-faces', material: shapes.find((s) => s.name === 'print')!.material, geometry: () => collect('face') },
  ];
}

/** What a circuit board is made of, seen where it's cut: pale resin and glass, whatever colour it's painted. */
const EDGE = new THREE.MeshStandardMaterial({ color: 0xcccbb8, roughness: 0.6 });
/** The same three for a board that lies on the desk. */
const LYING = {
  edge: grounded(EDGE.clone(), 'foot'),
  bodies: grounded(bodies.clone(), 'foot'),
  metal: grounded(tinMaterial.clone(), 'foot'),
};

/** Shapes made in one place, moved to another. */
export const moved = (shapes: readonly Shape[], matrix: THREE.Matrix4): Shape[] =>
  shapes.map((s) => ({ ...s, geometry: () => s.geometry().clone().applyMatrix4(matrix) }));

/** The copper under the paint of a cobalt board, where it shows as a track. */
export const TRACK = '#0f4a83';

/** Filled circles on the picture of the board, all of a size: `radius` and where in mm. */
export function rounds(p: Print, color: string, radius: number, ...places: (readonly [number, number])[]): void {
  p.g.fillStyle = color;
  for (const [x, z] of places) {
    p.g.beginPath();
    p.g.arc(p.x(x), p.z(z), p.mm(radius), 0, Math.PI * 2);
    p.g.fill();
  }
}

/** Copper under the paint, as lines along the points given, mm: a shade lighter than the rest. */
export function tracks(p: Print, color: string, width: number, ...lines: (readonly [number, number])[][]): void {
  const { g } = p;
  g.strokeStyle = color;
  g.lineWidth = p.mm(width);
  g.lineJoin = g.lineCap = 'round';
  for (const line of lines) {
    g.beginPath();
    line.forEach(([x, z], i) => (i ? g.lineTo(p.x(x), p.z(z)) : g.moveTo(p.x(x), p.z(z))));
    g.stroke();
  }
}

// ---- lit ----

let soft: THREE.Texture | null = null;
/** A round light that fades away to nothing. */
function softRound(): THREE.Texture {
  if (soft) return soft;
  const size = 64;
  const data = new Uint8Array(size * size * 4).fill(255);
  for (let i = 0; i < size * size; i++) {
    const d = Math.min(1, Math.hypot((i % size) - 31.5, Math.floor(i / size) - 31.5) / 31.5);
    data.fill(255 * (1 - d) ** 2 * (0.55 + 0.45 * Math.exp(-12 * d * d)), i * 4, i * 4 + 3);
  }
  soft = new THREE.DataTexture(data, size, size);
  soft.magFilter = THREE.LinearFilter;
  soft.needsUpdate = true;
  return soft;
}

/**
 * The light of an LED soldered on a board, `size` its lens and `at` the middle of that, in the module's frame.
 * `out` is the way it faces: up, unless the board stands.
 */
export function lamp(spec: {
  at: THREE.Vector3;
  size: readonly [number, number, number];
  color: number;
  out?: THREE.Vector3;
  on(now: Parameters<Live['update']>[0]): boolean;
}): Live {
  const { at, size, on, out = new THREE.Vector3(0, 1, 0) } = spec;
  const color = new THREE.Color(spec.color);
  const geometry = new THREE.BoxGeometry(...size);
  const material = new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color(1, 0.9, 0.7), 0.1) });
  material.toneMapped = false;
  const halo = new THREE.SpriteMaterial({
    map: softRound(),
    color: color.clone().multiplyScalar(0.27),
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const lens = new THREE.Mesh(geometry, material);
  lens.position.copy(at);
  const glow = new THREE.Sprite(halo);
  glow.position.copy(at).addScaledVector(out, 0.5);
  glow.scale.setScalar(7);
  glow.renderOrder = 6;
  const object = new THREE.Group();
  object.add(lens, glow);
  object.visible = false;
  const light = [
    { at: at.clone().addScaledVector(out, 1.6), color: color.clone().multiplyScalar(0.4), reach: 26, clear: 1 },
  ];
  return {
    object,
    update(now) {
      if (on(now) === object.visible) return false;
      object.visible = !object.visible;
      return true;
    },
    lights: () => (object.visible ? light : []),
    dispose() {
      geometry.dispose();
      material.dispose();
      halo.dispose();
    },
  };
}

/** Several things on one module that move or light up. */
export function together(...parts: readonly Live[]): Live {
  const object = new THREE.Group();
  object.add(...parts.map((p) => p.object));
  return {
    object,
    update(now) {
      const each = parts.map((p) => p.update(now));
      return each.includes('moved') ? 'moved' : each.includes(true);
    },
    lights: () => parts.flatMap((p) => p.lights?.() ?? []),
    dispose: () => parts.forEach((p) => p.dispose()),
  };
}
