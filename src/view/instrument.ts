// What the bench instruments (the scope and the supply) are built from, so that they look like a set. They
// follow real ones (a Siglent SDS1202X-E and a Korad KD3005D): an off-white front moulding on a dark slate
// body, black glass over the display, pale plastic knobs, and keys that light up. Front panel positions are x
// across from the centre and y up from the desk, mm.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasFont } from '../fonts';

/** How wide the rim round the front is, and how far it stands out past the panel. */
export const FRAME = 4;
const FRAME_PROUD = 1.4;
/** The feet: how far the case is off the desk. */
const LIFT = 2;
/** Canvas pixels per millimetre of printed panel. */
const PX = 10;

/** The panel's printing. */
export const PANEL_INK = {
  ground: '#d6d5d2',
  text: '#2b2e35',
  soft: '#6b6f78',
  area: '#a4aab4',
} as const;

const coverMaterial = new THREE.MeshStandardMaterial({ color: 0x4a4e55, roughness: 0.62 });
const frameMaterial = new THREE.MeshStandardMaterial({ color: 0xd6d5d2, roughness: 0.5 });
const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.85 });
const windowMaterial = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.22 });
/** Only what the glass reflects, added over the display: it doesn't dim what's behind it. */
const glassMaterial = new THREE.MeshStandardMaterial({
  color: 0x000000,
  roughness: 0.12,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
});

/**
 * How much the instruments' glass reflects, `tipped` this far (see pose.ts). On the way over, the room's lights sweep
 * across a whole screen in a few frames, and it looks like a flicker, not a reflection.
 */
export function calmGlass(tipped: number): void {
  glassMaterial.opacity = 1 - Math.sin(Math.PI * tipped) ** 0.5;
}

export const knobMaterial = new THREE.MeshStandardMaterial({ color: 0xe4e3e0, roughness: 0.42 });
export const knobMarkMaterial = new THREE.MeshStandardMaterial({ color: 0x4a4f59, roughness: 0.5 });

/** Keys are clear rubber, lit from behind when what they do is on. */
const keyMaterial = (color: number, glow: number): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.45, emissive: color, emissiveIntensity: glow });
export const KEYS = {
  plain: keyMaterial(0xdfe0e0, 0),
  off: keyMaterial(0xb9c4cf, 0),
  blue: keyMaterial(0x1f6fce, 0.12),
  green: keyMaterial(0x7dea5a, 0.45),
  red: keyMaterial(0xf2493c, 0.45),
  amber: keyMaterial(0xffb52e, 0.45),
} as const;

function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const [x, y] = [w / 2 - r, h / 2 - r];
  s.absarc(x, y, r, 0, Math.PI / 2, false);
  s.absarc(-x, y, r, Math.PI / 2, Math.PI, false);
  s.absarc(-x, -y, r, Math.PI, 1.5 * Math.PI, false);
  s.absarc(x, -y, r, 1.5 * Math.PI, 2 * Math.PI, false);
  s.closePath();
  return s;
}

/** The part of the front inside the frame, where the panel is. */
export function panelOf(size: { x: number; y: number }): { w: number; h: number; y: number } {
  return { w: size.x - 2 * FRAME, h: size.y - 2 * FRAME, y: size.y / 2 + LIFT };
}

/** An instrument's case standing on the desk: cover, front rim, feet and vents, all but the panel. */
export function instrumentCase(size: { x: number; y: number; z: number }, handle: boolean): THREE.Group {
  const { x: W, y: T, z: D } = size;
  const front = D / 2;
  const mid = T / 2 + LIFT;
  const group = new THREE.Group();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material): void => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const inset = 2.2;
  const back = 13; // where the cover stops, behind the front
  add(new RoundedBoxGeometry(W - 2 * inset, T - 2 * inset, D - back, 4, 4).translate(0, mid, -back / 2), coverMaterial);

  const outline = roundedRect(W, T, 6);
  outline.holes.push(roundedRect(W - 2 * FRAME, T - 2 * FRAME, 3));
  const bevel = 1.2;
  const depth = 12 + FRAME_PROUD - 2 * bevel;
  add(
    new THREE.ExtrudeGeometry(outline, {
      depth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelSegments: 4,
      curveSegments: 10,
    }).translate(0, mid, front + FRAME_PROUD - bevel - depth),
    frameMaterial,
  );

  const dark: THREE.BufferGeometry[] = [
    // What shows in the gap between the cover and the frame.
    new THREE.BoxGeometry(W - 7, T - 7, 20).translate(0, mid, front - 11),
  ];
  for (const x of [-1, 1])
    for (const z of [-1, 1])
      dark.push(new THREE.CylinderGeometry(5, 5.5, 3.8, 20).translate(x * (W / 2 - 12), 1.9, z * (D / 2 - 14)));
  // Slots down both sides, and across the back of the top.
  const slots = Math.floor((D - 48) / 4.5);
  for (const x of [-1, 1])
    for (let k = 0; k < slots; k++)
      dark.push(new THREE.BoxGeometry(0.1, T * 0.42, 1.5).translate(x * (W / 2 - inset), mid, -D / 2 + 16 + k * 4.5));
  for (let k = 0; k < 4; k++)
    dark.push(new THREE.BoxGeometry(W * 0.5, 0.1, 1.4).translate(0, T + LIFT - inset, -D / 2 + 13 + k * 4));
  add(mergeGeometries(dark)!, darkMaterial);

  if (handle) {
    // The carrying handle, folded flat, on a pivot at each end.
    const top = T + LIFT - inset;
    const long = W * 0.6;
    const parts = [new RoundedBoxGeometry(long, 3.4, 11, 3, 1.5).translate(0, top + 2.3, 4)];
    for (const x of [-1, 1])
      parts.push(new RoundedBoxGeometry(7, 4.2, 15, 3, 1.5).translate(x * (long / 2 - 1), top + 1.9, 4));
    add(mergeGeometries(parts)!, coverMaterial);
  }
  return group;
}

/** The printed panel: `print` draws on it, given where a point of the front is on the canvas. */
export function printedPanel(
  size: { x: number; y: number; z: number },
  print: (g: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, px: number) => void,
): THREE.Mesh {
  const { w, h, y: mid } = panelOf(size);
  const canvas = document.createElement('canvas');
  canvas.width = w * PX;
  canvas.height = h * PX;
  const g = canvas.getContext('2d')!;
  g.fillStyle = PANEL_INK.ground;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  print(
    g,
    (x) => (x + w / 2) * PX,
    (y) => (mid + h / 2 - y) * PX,
    PX,
  );
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w + 1, h + 1).translate(0, mid, size.z / 2),
    new THREE.MeshStandardMaterial({ map, roughness: 0.6 }),
  );
  mesh.receiveShadow = true;
  return mesh;
}

/** Text on a printed panel, `mm` high. */
export function panelText(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  mm: number,
  color: string = PANEL_INK.text,
  weight = 700,
): void {
  g.fillStyle = color;
  g.font = canvasFont('label', weight, mm * PX);
  g.fillText(text, x, y);
}

export interface Window {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Black glass standing a little out of the panel, the display (`screen`) lit behind it. */
export function displayWindow(outer: Window, screen: Window, map: THREE.Texture, front: number): THREE.Group {
  const group = new THREE.Group();
  const plate = new THREE.Mesh(
    new THREE.ExtrudeGeometry(roundedRect(outer.w, outer.h, 2.2), {
      depth: 0.5,
      bevelEnabled: true,
      bevelThickness: 0.5,
      bevelSize: 0.5,
      bevelOffset: -0.5,
      bevelSegments: 3,
      curveSegments: 6,
    }).translate(outer.x, outer.y, front),
    windowMaterial,
  );
  plate.castShadow = plate.receiveShadow = true;
  const lit = new THREE.Mesh(
    new THREE.PlaneGeometry(screen.w, screen.h).translate(screen.x, screen.y, front + 1.05),
    new THREE.MeshBasicMaterial({ map, toneMapped: false }),
  );
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(screen.w, screen.h).translate(screen.x, screen.y, front + 1.15),
    glassMaterial,
  );
  group.add(plate, lit, glass);
  return group;
}

/** What's behind a display's glass goes with the instrument it was made for; the rest is shared. */
export function disposeWindow(window: THREE.Group): void {
  window.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    if (o.material instanceof THREE.MeshBasicMaterial) {
      o.material.map?.dispose();
      o.material.dispose();
    }
  });
}

/**
 * The control (`userData.control`) the ray meets first on an instrument, or null: something else on it is in
 * the way, or there's nothing there.
 */
export function controlUnder<T extends string>(
  raycaster: THREE.Raycaster,
  ray: THREE.Ray,
  instrument: THREE.Object3D,
): T | null {
  raycaster.ray.copy(ray);
  let o: THREE.Object3D | null = raycaster.intersectObject(instrument, true)[0]?.object ?? null;
  for (; o; o = o.parent) if (o.userData.control) return o.userData.control as T;
  return null;
}

/** A plastic knob of radius `r` standing `depth` out along +z: a skirt, fine ribs for grip, and a dished top. */
export function ribbedKnob(r: number, depth: number): THREE.BufferGeometry {
  // Radius (as a share of r) and height of each ring, and how deep the ribs cut there.
  const rings: [number, number, number][] = [
    [1.1, 0, 0],
    [1.1, 0.8, 0],
    [1.02, 1.1, 0],
    [1, 1.3, 1],
    [0.97, depth - 0.9, 1],
    [0.9, depth - 0.15, 0.3],
    [0.83, depth, 0],
    [0.74, depth - 0.2, 0],
    [0, depth - 0.5, 0],
  ];
  const n = Math.max(12, Math.round((2 * Math.PI * r) / 1.3)) * 4;
  const at = (ring: number, k: number): [number, number, number] => {
    const [share, z, cut] = rings[ring];
    const radius = r * share - (k % 4 < 2 ? 0 : 0.35 * cut);
    const a = ((k % n) / n) * 2 * Math.PI;
    return [radius * Math.cos(a), radius * Math.sin(a), z];
  };
  const points: number[] = [];
  for (let i = 0; i + 1 < rings.length; i++)
    for (let k = 0; k < n; k++) {
      points.push(...at(i, k), ...at(i, k + 1), ...at(i + 1, k + 1));
      if (rings[i + 1][0] > 0) points.push(...at(i, k), ...at(i + 1, k + 1), ...at(i + 1, k));
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.computeVertexNormals();
  return toCreasedNormals(geometry, 0.6);
}

/** Knob travel, either side of straight up. */
export const KNOB_SWEEP = (135 * Math.PI) / 180;

/** Prints the scale round a knob of radius `r` at (`x`, `y`) on the canvas. Returns how far out it reaches, mm. */
export function knobScale(g: CanvasRenderingContext2D, x: number, y: number, px: number, r: number): number {
  const long = r + 2.6;
  for (let k = 0; k <= 20; k++) {
    const a = KNOB_SWEEP * (k / 10 - 1);
    const major = k % 5 === 0;
    const r0 = (r + 1.1) * px;
    const r1 = (major ? long : r + 1.9) * px;
    g.strokeStyle = major ? PANEL_INK.text : PANEL_INK.soft;
    g.lineWidth = major ? 4 : 2.5;
    g.beginPath();
    g.moveTo(x + Math.sin(a) * r0, y - Math.cos(a) * r0);
    g.lineTo(x + Math.sin(a) * r1, y - Math.cos(a) * r1);
    g.stroke();
  }
  return long;
}

const postMetal = new THREE.MeshStandardMaterial({ color: 0xd6c48a, metalness: 1, roughness: 0.3 });
const postRed = new THREE.MeshStandardMaterial({ color: 0xd22a35, roughness: 0.4 });
const postBlack = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.4 });
const postHole = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.9 });
let post: Record<'base' | 'metal' | 'hole' | 'cap', THREE.BufferGeometry> | null = null;

/** A binding post standing out along +z: a pale cap, as the knobs are, on a red or a black base. */
export function bindingPost(red: boolean): THREE.Group {
  post ??= {
    base: new THREE.CylinderGeometry(4.9, 5.2, 1.6, 36).rotateX(Math.PI / 2).translate(0, 0, 0.8),
    metal: mergeGeometries(
      [
        new THREE.CylinderGeometry(1.7, 1.7, 3, 16).rotateX(Math.PI / 2).translate(0, 0, 2.6),
        new THREE.RingGeometry(1.35, 2.2, 24).translate(0, 0, 8.05),
      ].map((g) => g.toNonIndexed()),
    )!,
    hole: new THREE.CircleGeometry(1.4, 20).translate(0, 0, 8),
    // The cap screws down onto a wire on the stud, and a plug goes into the hole through it.
    cap: ribbedKnob(3.5, 4.8).translate(0, 0, 3.3),
  };
  const group = new THREE.Group();
  for (const [geometry, material] of [
    [post.base, red ? postRed : postBlack],
    [post.metal, postMetal],
    [post.hole, postHole],
    [post.cap, knobMaterial],
  ] as const) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** The line on a knob's top showing where it points. */
export const knobLine = (r: number, depth: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(Math.max(0.6, r * 0.13), r * 0.46, 0.4).translate(0, r * 0.57, depth - 0.12);

/** A key `w` by `h` standing `depth` out along +z, its corners round. */
export const keyGeometry = (w: number, h: number, depth: number): THREE.BufferGeometry =>
  new THREE.ExtrudeGeometry(roundedRect(w, h, Math.min(w, h) * 0.38), {
    depth: depth - 0.6,
    bevelEnabled: true,
    bevelThickness: 0.6,
    bevelSize: 0.6,
    bevelOffset: -0.6,
    bevelSegments: 3,
    curveSegments: 6,
  });

/** What's printed on a key: a line or two of text on nothing. */
export function keyLegend(text: string, w: number, h: number, depth: number, mm: number, color: string): THREE.Mesh {
  const px = 16;
  const canvas = document.createElement('canvas');
  canvas.width = w * px;
  canvas.height = h * px;
  const g = canvas.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.font = canvasFont('label', 700, mm * px);
  const lines = text.split('\n');
  lines.forEach((line, i) =>
    g.fillText(line, canvas.width / 2, canvas.height / 2 + (i - (lines.length - 1) / 2) * mm * 1.12 * px),
  );
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(w, h).translate(0, 0, depth + 0.06),
    new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6 }),
  );
}

// ---- seven-segment digits ----

export const SEGMENTS: Record<string, string> = {
  '0': 'abcdef',
  '1': 'bc',
  '2': 'abdeg',
  '3': 'abcdg',
  '4': 'bcfg',
  '5': 'acdfg',
  '6': 'acdefg',
  '7': 'abc',
  '8': 'abcdefg',
  '9': 'abcdfg',
  L: 'def',
  O: 'abcdef',
  '-': 'g',
  ' ': '',
};

export type Pts = [number, number][];

function hSeg(x0: number, x1: number, y: number, t: number): Pts {
  return [
    [x0, y + t / 2],
    [x0 + t / 2, y],
    [x1 - t / 2, y],
    [x1, y + t / 2],
    [x1 - t / 2, y + t],
    [x0 + t / 2, y + t],
  ];
}
function vSeg(x: number, y0: number, y1: number, t: number): Pts {
  return [
    [x, y0 + t / 2],
    [x + t / 2, y0],
    [x + t, y0 + t / 2],
    [x + t, y1 - t / 2],
    [x + t / 2, y1],
    [x, y1 - t / 2],
  ];
}

export function segments(x: number, y: number, w: number, h: number, t: number): Record<string, Pts> {
  const gap = 1.5;
  const yc = y + h / 2;
  return {
    a: hSeg(x + gap, x + w - gap, y, t),
    g: hSeg(x + gap, x + w - gap, yc - t / 2, t),
    d: hSeg(x + gap, x + w - gap, y + h - t, t),
    f: vSeg(x, y + gap, yc - gap, t),
    b: vSeg(x + w - t, y + gap, yc - gap, t),
    e: vSeg(x, yc + gap, y + h - gap, t),
    c: vSeg(x + w - t, yc + gap, y + h - gap, t),
  };
}

export function fillPoly(g: CanvasRenderingContext2D, pts: Pts): void {
  g.beginPath();
  pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
  g.closePath();
  g.fill();
}
