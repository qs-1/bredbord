// What modules are drawn with: a small circuit board with what's printed on it, standing on its header pins.
//
// A module is drawn in a frame of its own, in mm: pin 1 at the left of a row of pins along x, which is at z = 0,
// the board reaching out towards +z, and y up from the breadboard's surface. As it's put down, its pins are at
// the back and it reads the right way up.

import * as THREE from 'three';
import { BOARD_HEIGHT as H, PITCH } from '../../engine/breadboard';
import { canvasFont } from '../../fonts';
import { tube } from '../geometry';
import { grounded, type SpillLight } from '../grounding';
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
  /**
   * Brings it up to date; true if it looks any different, or 'moved' if its shadow is to be painted again too: that's
   * for what's moved by hand, now and then, as a motor's would never be done. Called every frame, so it's to be quick
   * when nothing has.
   */
  update(now: Going): boolean | 'moved';
  /** The light it throws on what's round it, in the module's own frame. */
  lights?(): SpillLight[];
  /** Its LEDs with a lens, and how bright each is: drawn lit as all LEDs are (see glow.ts). */
  leds?(): readonly LensLed[];
  dispose(): void;
}

/** An LED with a round lens on a module. */
export interface LensLed {
  /** The middle of its dome, in the module's frame. */
  at: THREE.Vector3;
  color: number;
  /** Its size next to a 3 mm one standing in the breadboard. */
  scale: number;
  /** 0 to 1. */
  level: number;
}

/** Where one that lies beside the board is from its pins. */
export interface Lie {
  /** From its pins to where the board ends, mm. */
  out: number;
  /** Its first pin is to the right, seen from the board; or on a rail, the nearer of the two to the edge. */
  crossed: boolean;
  /** Its two pins are one behind the other, in the + and the − row of a power rail. */
  rail?: boolean;
}

export interface ModuleModel {
  shapes: readonly Shape[];
  /** What's printed on it that goes by the part's value (`ModuleDef.speed`). The same value gives the same shapes. */
  marked?: (value: number) => readonly Shape[];
  rooms: readonly Room[];
  /**
   * What can be pressed on it, by the name its chip knows it by (`ChipIO.pressed`): held down while the mouse is. One
   * that `sets` something round it instead (`ModuleDef.senses`) does so with a click, and isn't there while that's so.
   */
  controls?: readonly { name: string; room: Room; sets?: { key: string; to: number } }[];
  live?: () => Live;
  /** Some of what's live is there with the power off too, like a knob that turns. All of it is taken to be with a lead. */
  solid?: true;
  /**
   * For one that lies on the desk beside the board (`ModuleDef.beside`): its lead, with the plug on its pins, in the
   * usual frame. All the rest is then measured from the board's edge and the desk: z from that edge, y from the desk.
   */
  lead?: { shapes(lie: Lie): readonly Shape[]; rooms: readonly Room[] };
  /** The same one lying behind the board, where its front still has to face you. Its frame is turned to face away. */
  far?: ModuleModel;
}

/** How high a module's circuit board stands on its header's plastic, and how thick it is, mm. */
export const SPACER = 2.5;
export const PCB = 1.6;
export const PCB_TOP = SPACER + PCB;

export const pinX = (i: number, pins: number): number => (i - (pins - 1) / 2) * PITCH;

export const PCB_COLORS = {
  blue: '#1f4c86',
  teal: '#0f6273',
  leaf: '#137a45',
  sea: '#0a675c',
  cobalt: '#155a9a',
  green: '#1d6b3c',
  black: '#1d1f22',
  red: '#a8302b',
  purple: '#4b2d73',
  white: '#e9e8e4',
} as const;

const SILK = '#eef2f6';
const plains = new Map<string, THREE.Material>();
/** A plain material by its colour, one for all that use it. `on`: what lies on the desk is shaded as things there are. */
export function plain(
  color: number | string,
  roughness = 0.5,
  metalness = 0,
  on: 'part' | 'foot' = 'part',
): THREE.Material {
  const key = `${color}|${roughness}|${metalness}|${on}`;
  let m = plains.get(key);
  if (!m) {
    plains.set(key, (m = new THREE.MeshStandardMaterial({ color, roughness, metalness })));
    if (on === 'foot') grounded(m, on);
  }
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
  /** Its outline, for one that isn't a box: drawn as it's seen from above, so what's towards you is down (−z is y). */
  shape?: () => THREE.Shape;
  /** For one lying on the desk: how high its underside is there, on the ends of what's soldered through it. */
  desk?: number;
  /** How thick it is, for one that's a film and not a stiff board, mm. */
  thick?: number;
  print?(p: Print): void;
}

/** Pixels per mm of what's printed, and how long a picture any phone can take. */
const FINE = 24;
const LONGEST = 4096;

/** A circuit board on its header: board, print, header and pins. One without `pins` is the bare board. */
export function board(spec: BoardSpec): Shape[] {
  const { x0, x1, z0, z1, pins, holes = [], hole = 2.6, corner = 0.8, desk, thick = PCB } = spec;
  const under = desk ?? SPACER;
  const [w, d] = [x1 - x0, z1 - z0];
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  const px = Math.min(FINE, LONGEST / Math.max(w, d));
  const round = spec.shape ? 48 : 10;
  const outline = (): THREE.Shape => {
    if (spec.shape) return spec.shape();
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
    const [canvas, g] = canvas2d(w * px, d * px);
    const p: Print = {
      g,
      x: (mm) => (mm - x0) * px,
      z: (mm) => (mm - z0) * px,
      mm: (length) => length * px,
      text(words, x, z, size = 1.2, turn = 0) {
        g.save();
        g.translate(p.x(x), p.z(z));
        g.rotate(turn);
        g.fillStyle = spec.color === 'white' ? '#26282b' : SILK;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.font = canvasFont('label', 600, size * 1.35 * px);
        g.fillText(words, 0, 0);
        g.restore();
      },
      outline(ax, az, bx, bz, width = 0.16) {
        g.strokeStyle = SILK;
        g.lineWidth = width * px;
        g.strokeRect(p.x(ax), p.z(az), (bx - ax) * px, (bz - az) * px);
      },
    };
    g.fillStyle = PCB_COLORS[spec.color];
    g.fillRect(0, 0, canvas.width, canvas.height);
    speckle(g, canvas.width, canvas.height, w * d * 1.6, 'rgba(0, 0, 0, 0.16)', 'rgba(255, 255, 255, 0.05)');
    for (const [x, z] of holes) {
      g.fillStyle = '#c9ccd1';
      g.beginPath();
      g.arc(p.x(x), p.z(z), (hole / 2 + 0.7) * px, 0, Math.PI * 2);
      g.fill();
    }
    if (spec.names !== 'none')
      pins.forEach((name, i) => p.text(name, pinX(i, pins.length), spec.names === 'above' ? -2.1 : 2.1, 1));
    spec.print?.(p);
    const made = new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: 0.4 });
    return desk === undefined ? made : grounded(made, 'foot');
  };
  return [
    {
      name: 'pcb',
      material: plain(PCB_COLORS[spec.color], 0.4, 0, desk === undefined ? 'part' : 'foot'),
      geometry: () =>
        new THREE.ExtrudeGeometry(outline(), { depth: thick, bevelEnabled: false, curveSegments: round })
          .rotateX(-Math.PI / 2)
          .translate(0, under, 0),
    },
    {
      name: 'print',
      material: once(printed),
      geometry: () => {
        const top = new THREE.ShapeGeometry(outline(), round)
          .rotateX(-Math.PI / 2)
          .translate(0, under + thick + 0.015, 0);
        // The picture goes across the whole board, whatever its outline.
        const [at, uv] = [top.getAttribute('position'), top.getAttribute('uv')];
        for (let i = 0; i < uv.count; i++) uv.setXY(i, (at.getX(i) - cx) / w + 0.5, 0.5 - (at.getZ(i) - cz) / d);
        return top;
      },
    },
    ...(pins.length ? header(pins.length) : []),
  ];
}

/** A row of header pins at z = 0, soldered through a board standing on them, its top at `top`. */
export function header(pins: number, top = PCB_TOP): Shape[] {
  return [
    { name: 'header', material: epoxyMaterial, geometry: () => block(pins * PITCH, SPACER, 2.5, 0, SPACER / 2, 0) },
    {
      name: 'pins',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          Array.from({ length: pins }, (_, i) => [
            block(0.64, top + HOLE_DEPTH + 0.8, 0.64, pinX(i, pins), (top + 0.8 - HOLE_DEPTH) / 2, 0),
            new THREE.SphereGeometry(0.75, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)
              .scale(1, 0.6, 1)
              .translate(pinX(i, pins), top, 0),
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

/** Makes something for a value the first time that's asked for. */
export function forEach<T>(make: (value: number) => T): (value: number) => T {
  const made = new Map<number, T>();
  return (value) => {
    if (!made.has(value)) made.set(value, make(value));
    return made.get(value)!;
  };
}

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

// ---- leads, for what lies on the desk beside the board ----

export type At = readonly [number, number, number];

/** How tall a plug or a jumper wire's end stands, mm. */
export const PLUG = 14;

/**
 * The way a wire of a lead goes, in the lead's frame: up from `from`, where it leaves its pin or its plug, over in an
 * arch that clears the board's edge, and on by the places in `by`, the last where it ends. Those are measured as the
 * body is, from the board's edge and the desk. `over`: how much higher than usual it goes, to keep off its neighbours.
 */
export function leadPath({ out }: Lie, from: At, by: readonly At[], over = 0): THREE.Vector3[] {
  const [x, y, z] = from;
  const [toX, , toZ] = by[0];
  const far = out + toZ;
  const within = (v: number, least: number, most: number): number => Math.min(most, Math.max(least, v));
  const top = within(0.3 * far, 4, 22);
  const high = y + within(0.22 * far, 4, 13) + over;
  // Across to where it's going a little at a time, straight at both ends.
  const across = (at: number): number => x + (toX - x) * THREE.MathUtils.smoothstep(at / far, 0, 1);
  const path = [new THREE.Vector3(x, y, z), new THREE.Vector3(x, y + 2.5, z)];
  path.push(new THREE.Vector3(across(top), high, top));
  // Over the edge it's on its way down to where it's going, and still clear of what's plugged in there.
  const down = THREE.MathUtils.mapLinear(out, top, far, high, by[0][1] - H);
  if (out > top + 4) path.push(new THREE.Vector3(across(out), Math.max(4, down), out));
  return [...path, ...by.map(([bx, height, bz]) => new THREE.Vector3(bx, height - H, out + bz))];
}

export interface Wire {
  color: number;
  /** Places it goes through; it bends smoothly from one to the next. */
  path: readonly THREE.Vector3[];
  /** Half its thickness with its insulation, mm. */
  radius?: number;
}

/** A bend is drawn in steps of no more than this, radians. */
const BEND = 0.12;

/** Wires drawn all together, each in its colour: a lead's, in its own frame, or (`foot`) a body's, lying on the desk. */
export function wires(name: string, make: () => readonly Wire[], on: 'part' | 'foot' = 'part'): Shape {
  return {
    name,
    material: insulation[on],
    geometry: () =>
      mergeGeometries(
        make().map(({ color, path, radius = 0.65 }) => {
          const smooth = new THREE.CatmullRomCurve3([...path], false, 'centripetal').getPoints(path.length * 14);
          // Coming down steeply it would swing under the desk before it straightens out.
          for (const p of smooth) p.y = Math.max(p.y, (on === 'foot' ? 0 : -H) + radius + 0.02);
          // Straight runs need no points between their ends.
          const kept = [smooth[0]];
          let way = smooth[1].clone().sub(smooth[0]).normalize();
          for (let i = 1; i + 1 < smooth.length; i++) {
            const next = smooth[i + 1].clone().sub(smooth[i]).normalize();
            if (next.angleTo(way) < BEND) continue;
            kept.push(smooth[i]);
            way = next;
          }
          kept.push(smooth[smooth.length - 1]);
          const g = tube(kept, radius, 7);
          const rgb = new THREE.Color(color).toArray();
          const colors = Float32Array.from({ length: g.getAttribute('position').count * 3 }, (_, i) => rgb[i % 3]);
          return g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        }),
      )!,
  };
}
const insulation = { part: wireMaterial('part'), foot: wireMaterial('foot') };
function wireMaterial(on: 'part' | 'foot'): THREE.Material {
  return grounded(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42 }), on);
}

/**
 * The black plugs of a lead standing in the breadboard, on its row of pins: `each` pins to a plug. The little windows
 * in their sides show the metal of the pins inside.
 */
export function plugs(pins: number, each: number): Shape[] {
  const at = Array.from({ length: pins }, (_, i) => pinX(i, pins));
  const middles = Array.from({ length: pins / each }, (_, k) => pinX(k * each + (each - 1) / 2, pins));
  return [
    {
      name: 'leads-plug',
      material: epoxyMaterial,
      geometry: () => mergeGeometries(middles.map((x) => block(each * PITCH - 0.06, PLUG, 2.5, x, PLUG / 2, 0, 0.3)))!,
    },
    {
      name: 'leads-pins',
      material: tinMaterial,
      geometry: () =>
        mergeGeometries(
          at.flatMap((x) => [
            block(0.64, HOLE_DEPTH + 0.2, 0.64, x, (0.2 - HOLE_DEPTH) / 2, 0),
            new THREE.BoxGeometry(1.1, 2.4, 2.54).translate(x, 8.6, 0),
          ]),
        )!,
    },
  ];
}

export const plugRoom = (pins: number): Room => ({
  x0: (-pins * PITCH) / 2,
  x1: (pins * PITCH) / 2,
  z0: -1.27,
  z1: 1.27,
  top: PLUG,
});

/**
 * The lead of a body with a row of pins at one end of it, a wire to each: over the breadboard's edge, down past that
 * end and round into it. `x` is where the wires go in, `y` how high and `z` the middle of the row, its first pin at the
 * back; `turned` is what the body is turned about to lie behind the breadboard (`far`).
 */
export function endLead(
  o: { colors: readonly number[]; x: number; y: number; z: number; pitch?: number; turned: number },
  far: boolean,
): NonNullable<ModuleModel['lead']> {
  const { colors, y, turned, pitch = PITCH } = o;
  const n = colors.length;
  const x = far ? -o.x : o.x;
  const side = Math.sign(x);
  const ends = (pin: number): At[] => {
    const at = o.z + (pin - (n - 1) / 2) * pitch;
    const z = far ? turned - at : at;
    return [
      [x + side * 8, y + 9, z - 6],
      [x + side * 9.4, y + 2.6, z - 1.3],
      [x + side * 5, y, z],
      [x - side * 0.4, y, z],
    ];
  };
  return {
    rooms: [plugRoom(n)],
    shapes: (lie) => [
      ...plugs(n, 1),
      wires('leads-wires', () =>
        colors.map((color, i) => ({
          color,
          radius: 0.6,
          // Those that go further go higher, over the others.
          path: leadPath(lie, [pinX(lie.crossed ? n - 1 - i : i, n), PLUG, 0], ends(i), (far ? n - 1 - i : i) * 1.7),
        })),
      ),
    ],
  };
}

// ---- the same thing turned half round, `depth` from the board's edge to where its own z = 0 comes ----

export const turnedAt = ([x, y, z]: At, depth: number): At => [-x, y, depth - z];

export const turnedShapes = (shapes: readonly Shape[], depth: number): Shape[] =>
  shapes.map((shape) => ({
    ...shape,
    geometry: () => shape.geometry().rotateY(Math.PI).translate(0, 0, depth),
  }));

export const turnedRooms = (rooms: readonly Room[], depth: number): Room[] =>
  rooms.map((room) => ({ ...room, x0: -room.x1, x1: -room.x0, z0: depth - room.z1, z1: depth - room.z0 }));

export function turnedLive(live: Live, depth: number): Live {
  const object = new THREE.Group().add(live.object);
  object.rotation.y = Math.PI;
  object.position.z = depth;
  const { lights, leds } = live;
  const turn = <T extends { at: THREE.Vector3 }>(one: T): T => ({
    ...one,
    at: new THREE.Vector3(...turnedAt([one.at.x, one.at.y, one.at.z], depth)),
  });
  return {
    ...live,
    object,
    ...(lights && { lights: () => lights().map(turn) }),
    ...(leds && { leds: () => leds().map(turn) }),
  };
}
