// Seven-segment digits, as the parts that show numbers draw them: the outlines of their bars and points, dull while
// they're off, and what lies over them lit.

import * as THREE from 'three';
import { mergeGeometries } from '../solids';

export interface Digit {
  /** Its width and height between the middles of its bars, mm. */
  width: number;
  height: number;
  /** How thick a bar is, and how far from where two of them meet it ends. */
  bar: number;
  gap: number;
  /** How far it leans to the right for each mm up. */
  lean: number;
}

export type Outline = THREE.Vector2[];

/** Segments a to g about the middle of a digit at `cx`, x to the right and y down the face. */
export function digitBars({ width, height, bar, gap, lean }: Digit, cx = 0): Outline[] {
  const [x, y, t] = [width / 2, height / 2, bar / 2];
  const between = (x0: number, y0: number, x1: number, y1: number): Outline => {
    const length = Math.hypot(x1 - x0, y1 - y0);
    const [dx, dy] = [(x1 - x0) / length, (y1 - y0) / length];
    return [
      [gap, 0],
      [gap + t, t],
      [length - gap - t, t],
      [length - gap, 0],
      [length - gap - t, -t],
      [gap + t, -t],
    ].map(([along, off]) => {
      const at = y0 + dy * along + dx * off;
      return new THREE.Vector2(cx + x0 + dx * along - dy * off - lean * at, at);
    });
  };
  return [
    between(-x, -y, x, -y),
    between(x, -y, x, 0),
    between(x, 0, x, y),
    between(-x, y, x, y),
    between(-x, 0, -x, y),
    between(-x, -y, -x, 0),
    between(-x, 0, x, 0),
  ];
}

/** A round one, for a point or half a colon. */
export const roundLamp = (x: number, y: number, r: number): Outline =>
  Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2;
    return new THREE.Vector2(x + r * Math.cos(a), y + r * Math.sin(a));
  });

/** They lie flat, facing up, about the middle of the face. */
export const lampShapes = (lamps: readonly Outline[]): THREE.BufferGeometry =>
  mergeGeometries(
    lamps.map((outline) =>
      new THREE.ShapeGeometry(new THREE.Shape(outline.map(({ x, y }) => new THREE.Vector2(x, -y)))).rotateX(
        -Math.PI / 2,
      ),
    ),
  )!;

export interface LitLamps {
  mesh: THREE.Mesh;
  /** Lamp `i` in a colour, or out. */
  set(i: number, color: THREE.Color | null): void;
  /** After any have been set. */
  changed(): void;
  dispose(): void;
}

/** The same lamps lit, each a colour of its own, with their middle at `at`. */
export function litLamps(lamps: readonly Outline[], at: THREE.Vector3): LitLamps {
  const geometry = lampShapes(lamps).translate(at.x, at.y, at.z);
  const starts: number[] = [0];
  for (const outline of lamps) starts.push(starts.at(-1)! + outline.length);
  const colors = new THREE.BufferAttribute(new Float32Array(starts.at(-1)! * 4), 4);
  geometry.setAttribute('color', colors);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    toneMapped: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 6;
  return {
    mesh,
    set(i, color) {
      for (let v = starts[i]; v < starts[i + 1]; v++)
        colors.setXYZW(v, color?.r ?? 0, color?.g ?? 0, color?.b ?? 0, color ? 1 : 0);
    },
    changed: () => void (colors.needsUpdate = true),
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
