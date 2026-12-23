// What a keypad and a remote control are made of: a flat thing on the desk with a printed face and keys to press.

import * as THREE from 'three';
import { grounded } from '../grounding';
import { moulded, roundedBox } from '../solids';
import { canvas2d, toTexture } from '../textures';
import { once, plain, type Live, type Room, type Shape } from './kit';

export interface Slab {
  /** Its edges on the desk, mm, its top (`z0`) towards the breadboard, and how thick it is. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  height: number;
  corner: number;
  color: string;
  roughness: number;
  /** Pixels per mm of what's printed. */
  px: number;
  /** Draws its face in mm, 0, 0 at its top left. */
  print(g: CanvasRenderingContext2D, width: number, depth: number): void;
}

/** A key: its middle on the slab's face, from the top left, and half its size. Round, or square. */
export interface PressKey {
  name: string;
  x: number;
  z: number;
  half: number;
  round?: boolean;
}

export function slab(s: Slab): Shape[] {
  const [w, d] = [s.x1 - s.x0, s.z1 - s.z0];
  const [cx, cz] = [(s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2];
  const edge = Math.min(0.5, s.height / 3);
  const outline = roundedBox(w, d, s.corner, 8);
  return [
    {
      name: 'slab',
      material: plain(s.color, s.roughness, 0, 'foot'),
      geometry: () =>
        moulded(outline, [
          [0, edge],
          [edge, 0],
          [s.height - edge, 0],
          [s.height, edge],
        ]).translate(cx, 0, cz),
    },
    {
      name: 'face',
      material: once(() => {
        const [canvas, g] = canvas2d(w * s.px, d * s.px);
        g.fillStyle = s.color;
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.scale(s.px, s.px);
        s.print(g, w, d);
        return grounded(new THREE.MeshStandardMaterial({ map: toTexture(canvas), roughness: s.roughness }), 'foot');
      }),
      geometry: () => {
        const flat = new THREE.ShapeGeometry(
          new THREE.Shape(outline(edge + 0.05).map(({ x, y }) => new THREE.Vector2(x, y))),
        );
        const [at, uv] = [flat.getAttribute('position'), flat.getAttribute('uv')];
        for (let i = 0; i < uv.count; i++) uv.setXY(i, at.getX(i) / w + 0.5, at.getY(i) / d + 0.5);
        return flat.rotateX(-Math.PI / 2).translate(cx, s.height + 0.015, cz);
      },
    },
  ];
}

export const slabRoom = ({ x0, x1, z0, z1, height }: Slab): Room => ({ x0, x1, z0, z1, top: height });

/** Its keys as things to press, each a little wider than it's printed. */
export const slabControls = (s: Slab, keys: readonly PressKey[]): { name: string; room: Room }[] =>
  keys.map(({ name, x, z, half }) => ({
    name,
    room: {
      x0: s.x0 + x - half - 0.6,
      x1: s.x0 + x + half + 0.6,
      z0: s.z0 + z - half - 0.6,
      z1: s.z0 + z + half + 0.6,
      bottom: 0,
      top: s.height + 0.8,
    },
  }));

/** Shows which of its keys are down: pushed in, and so in the shade. */
export function slabPresses(s: Slab, keys: readonly PressKey[]): Live {
  const material = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const [round, square] = [new THREE.CircleGeometry(1, 28), new THREE.PlaneGeometry(2, 2)];
  const object = new THREE.Group();
  const marks = keys.map(({ x, z, half, round: is }) => {
    const mark = new THREE.Mesh(is ? round : square, material);
    mark.rotation.x = -Math.PI / 2;
    mark.scale.setScalar(half);
    mark.position.set(s.x0 + x, s.height + 0.05, s.z0 + z);
    mark.visible = false;
    object.add(mark);
    return mark;
  });
  return {
    object,
    update({ pressed }) {
      let changed = false;
      keys.forEach(({ name }, i) => {
        const down = pressed.has(name);
        if (marks[i].visible !== down) [marks[i].visible, changed] = [down, true];
      });
      return changed;
    },
    dispose() {
      material.dispose();
      round.dispose();
      square.dispose();
    },
  };
}
