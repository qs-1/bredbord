// The shape of a DIP chip as it comes out of the mould: sides that slope in from a parting line half way
// up, a notch pressed into the end by pin 1, a dimple beside pin 1, and legs stamped from sheet metal
// that come out of the parting line, bend down over a radius and narrow to a pin.

import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** Points round one end's notch, and round each of the body's upright edges. */
const NOTCH_STEPS = 12;
const EDGE_STEPS = 3;

interface Layer {
  y: number;
  /** How far in from the widest outline, mm. */
  inset: number;
  /** Whether the notch is cut into it. */
  notch: boolean;
}

/** An outline of the body, clockwise seen from above, always with the same number of points. */
function outline(length: number, width: number, layer: Layer, notchR: number, edge: number): THREE.Vector2[] {
  const x = length / 2 - layer.inset;
  const z = width / 2 - layer.inset;
  const pts: THREE.Vector2[] = [];
  const corner = (cx: number, cz: number, from: number): void => {
    for (let i = 0; i <= EDGE_STEPS; i++) {
      const a = from + (i / EDGE_STEPS) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + edge * Math.cos(a), cz + edge * Math.sin(a)));
    }
  };
  corner(x - edge, z - edge, 0);
  corner(-x + edge, z - edge, Math.PI / 2);
  // Up the end by pin 1, round the notch where there is one and straight past where there isn't.
  for (let i = 0; i <= NOTCH_STEPS; i++) {
    const a = Math.PI / 2 - (i / NOTCH_STEPS) * Math.PI;
    pts.push(new THREE.Vector2(-x + (layer.notch ? notchR * Math.cos(a) : 0), notchR * Math.sin(a)));
  }
  corner(-x + edge, -z + edge, Math.PI);
  corner(x - edge, -z + edge, 1.5 * Math.PI);
  return pts;
}

/**
 * A chip's body, `seat` mm up and `height` mm tall. Two groups: the moulded body, then its flat top, whose
 * uvs run 0..1 across `label` (the size of the printed marking).
 */
export function chipBody(
  length: number,
  width: number,
  seat: number,
  height: number,
  parting: number,
  label: { length: number; width: number },
): THREE.BufferGeometry {
  const top = seat + height;
  const draft = 0.24;
  const notchR = Math.min(1.15, width * 0.17);
  const floor = top - 0.75;
  const at = (y: number): number =>
    y >= parting ? (draft * (y - parting)) / (top - parting) : (draft * (parting - y)) / (parting - seat);
  const layers: Layer[] = [
    { y: seat, inset: at(seat) + 0.12, notch: false },
    { y: seat + 0.12, inset: at(seat + 0.12), notch: false },
    { y: parting, inset: 0, notch: false },
    { y: floor, inset: at(floor), notch: false },
    // The same height again with the notch cut in: the step between the two is the notch's floor.
    { y: floor, inset: at(floor), notch: true },
    { y: top - 0.16, inset: at(top - 0.16), notch: true },
    { y: top - 0.05, inset: at(top) + 0.04, notch: true },
    { y: top, inset: at(top) + 0.16, notch: true },
  ];
  const rings = layers.map((l) => outline(length, width, l, notchR, 0.18));
  const n = rings[0].length;
  const positions: number[] = [];
  const put = (l: number, i: number): void => {
    const p = rings[l][i % n];
    positions.push(p.x, layers[l].y, p.y);
  };
  for (let l = 0; l < layers.length - 1; l++) {
    for (let i = 0; i < n; i++) {
      put(l, i);
      put(l + 1, i);
      put(l + 1, i + 1);
      put(l, i);
      put(l + 1, i + 1);
      put(l, i + 1);
    }
  }
  const face = (l: number, up: boolean): number[] => {
    const out: number[] = [];
    for (const t of THREE.ShapeUtils.triangulateShape(rings[l], [])) {
      const [a, b, c] = t.map((i) => rings[l][i]);
      const flips = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0;
      for (const p of flips === up ? [a, c, b] : [a, b, c]) out.push(p.x, layers[l].y, p.y);
    }
    return out;
  };
  positions.push(...face(0, false));
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const shaped = toCreasedNormals(body, 0.6);
  const lid = new THREE.BufferGeometry();
  const lidAt = face(layers.length - 1, true);
  lid.setAttribute('position', new THREE.Float32BufferAttribute(lidAt, 3));
  lid.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      lidAt.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  const uv = (g: THREE.BufferGeometry): void => {
    const p = g.attributes.position;
    const out = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      out[i * 2] = p.getX(i) / label.length + 0.5;
      out[i * 2 + 1] = 0.5 - p.getZ(i) / label.width;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(out, 2));
  };
  uv(shaped);
  uv(lid);
  return mergeGeometries([shaped, lid], true)!;
}

interface Station {
  /** Out from the middle of the chip, and up, mm. */
  z: number;
  y: number;
  /** Which way the sheet runs here: 0 straight out, π/2 straight down. */
  turn: number;
  width: number;
}

/** One leg on the +z side, at x = 0: a strip of sheet metal following its stations. */
function leg(stations: readonly Station[], thickness: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const corners = stations.map((s) => {
    // Square to the sheet: up where it runs out, outwards where it runs down.
    const ny = Math.cos(s.turn) * (thickness / 2);
    const nz = Math.sin(s.turn) * (thickness / 2);
    const w = s.width / 2;
    return [
      [-w, s.y + ny, s.z + nz],
      [w, s.y + ny, s.z + nz],
      [w, s.y - ny, s.z - nz],
      [-w, s.y - ny, s.z - nz],
    ];
  });
  for (let i = 0; i < corners.length - 1; i++) {
    for (let k = 0; k < 4; k++) {
      const a = corners[i][k];
      const b = corners[i][(k + 1) % 4];
      const c = corners[i + 1][(k + 1) % 4];
      const d = corners[i + 1][k];
      positions.push(...a, ...d, ...c, ...a, ...c, ...b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return toCreasedNormals(g, 0.7);
}

export interface SheetLeg {
  /** Where it comes out of the body and where it goes down, mm out from the part's middle. */
  half: number;
  down: number;
  /** How high it comes out. */
  out: number;
  /** How wide it is above the board, and as a pin in the hole. */
  wide: number;
  pin: number;
  /** How far down the hole it goes. */
  depth: number;
  /** How many flats its bend is made of. */
  flats?: number;
}

/** A leg stamped from sheet: out of the body towards +z, over a bend, and down, narrowing to a pin at the board. */
export function sheetLeg({ half, down, out, wide, pin, depth, flats = 5 }: SheetLeg): THREE.BufferGeometry {
  const bend = Math.min(0.55, down - half + 0.1);
  const stations: Station[] = [{ z: half - 0.35, y: out, turn: 0, width: wide }];
  for (let i = 0; i <= flats; i++) {
    const a = (i / flats) * (Math.PI / 2);
    stations.push({ z: down - bend + bend * Math.sin(a), y: out - bend + bend * Math.cos(a), turn: a, width: wide });
  }
  const step = Math.min(0.62, out - bend - 0.05);
  if (pin < wide)
    stations.push(
      { z: down, y: step, turn: Math.PI / 2, width: wide },
      { z: down, y: step - 0.32, turn: Math.PI / 2, width: pin },
    );
  stations.push({ z: down, y: -depth, turn: Math.PI / 2, width: pin });
  return leg(stations, 0.25);
}

/** Both rows of a DIP's legs, `count` a side and `span` apart. In a socket there's less of them to see. */
export function chipLegGeometry(
  count: number,
  pitch: number,
  half: number,
  span: number,
  out: number,
  depth: number,
  socketed = false,
): THREE.BufferGeometry {
  const shown = socketed ? { pin: 1.42, flats: 2 } : { pin: 0.48 };
  const one = sheetLeg({ half, down: span / 2, out, wide: 1.42, depth, ...shown });
  const all: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) / 2) * pitch;
    all.push(one.clone().translate(x, 0, 0), one.clone().rotateY(Math.PI).translate(x, 0, 0));
  }
  return mergeGeometries(all)!;
}
