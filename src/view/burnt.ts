// How a burnt-out part looks: charred all over, or, on a chip or a board with room for it, a scorched crater where it
// went. What's charred is drawn as it was before and the crater is in sample.ts, so nothing is compiled as a part dies.

import * as THREE from 'three';
import type { Burnt } from '../engine/circuit';
import type { PartDef } from '../engine/parts';
import { piecesBounds, type Piece } from './batcher';
import { cached } from './solids';
import { canvas2d, toTexture } from './textures';

const SOOT = new THREE.Color(0x0d0b0a);
/** How much of its own colour is left. */
const LEFT = 0.22;
/** The crater, mm across: of a whole chip or board, and of one pin of it. */
const [WHOLE, PIN] = [7, 4];
/** How far in from the edge of its body a pin's is, mm. */
const INSIDE = 1.7;

/** Those with a flat top to have a crater in. */
const FLAT = new Set<PartDef['kind']>(['dip', 'nano', 'pico', 'esp32', 'lcd', 'tft', 'amp', 'display', 'bargraph']);

const charred = new WeakMap<THREE.Material, THREE.Material>();

/** A material with soot over it. It's drawn by the same program as the clean one. */
function sooty(material: THREE.Material): THREE.Material {
  let burnt = charred.get(material);
  if (!burnt) {
    burnt = material.clone();
    burnt.userData = { ...material.userData };
    burnt.onBeforeCompile = material.onBeforeCompile;
    burnt.customProgramCacheKey = material.customProgramCacheKey;
    if (burnt instanceof THREE.MeshStandardMaterial) {
      burnt.color.lerp(SOOT, 1 - LEFT);
      burnt.roughness = Math.max(0.85, burnt.roughness);
      burnt.metalness *= 0.3;
    }
    charred.set(material, burnt);
  }
  return burnt;
}

let crater: THREE.Material | null = null;
function craterMaterial(): THREE.Material {
  if (crater) return crater;
  const PX = 128;
  const [canvas, g] = canvas2d(PX, PX);
  const middle = PX / 2;
  // Ash in a ragged ring round a black hole: on black plastic it's the ash that shows, on a green board the black.
  const ash = g.createRadialGradient(middle, middle, 0, middle, middle, middle);
  for (const [at, color] of [
    [0, 'rgba(8,7,6,1)'],
    [0.3, 'rgba(12,10,9,1)'],
    [0.38, 'rgba(120,112,102,0.95)'],
    [0.5, 'rgba(92,80,68,0.8)'],
    [0.72, 'rgba(38,30,24,0.45)'],
    [1, 'rgba(20,16,12,0)'],
  ] as const)
    ash.addColorStop(at, color);
  g.fillStyle = ash;
  g.fillRect(0, 0, PX, PX);
  g.fillStyle = 'rgba(8,7,6,0.75)';
  for (let i = 0; i < 26; i++) {
    const [turn, far] = [i * 2.4, middle * (0.3 + 0.5 * ((i * 0.618) % 1))];
    g.beginPath();
    g.arc(middle + Math.cos(turn) * far, middle + Math.sin(turn) * far, 1.5 + (i % 4), 0, 2 * Math.PI);
    g.fill();
  }
  crater = new THREE.MeshStandardMaterial({
    map: toTexture(canvas),
    transparent: true,
    depthWrite: false,
    roughness: 1,
  });
  // It lies on the part: it casts nothing.
  crater.userData.noShadow = true;
  return crater;
}

/** Where on top of a part something has gone: over pin `pin`, just inside its edge, or in the middle of it. */
export function burntSpot(pieces: readonly Piece[], pins: readonly THREE.Vector3[], pin?: number): THREE.Vector3 {
  // Not a shadow, nor another crater.
  const body = pieces.filter((p) => ![p.material].flat().some((m) => m.userData.noShadow));
  const box = piecesBounds(body);
  const at = box.getCenter(new THREE.Vector3());
  if (pin !== undefined && pins[pin - 1]) {
    const within = box.clone().expandByVector(new THREE.Vector3(-INSIDE, 0, -INSIDE));
    at.copy(pins[pin - 1]).clamp(within.min, within.max);
  }
  // Down onto whatever is there.
  const ray = new THREE.Raycaster(new THREE.Vector3(at.x, box.max.y + 1, at.z), new THREE.Vector3(0, -1, 0));
  const hits = body.flatMap(({ geometry, material, matrix }) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixWorld.copy(matrix);
    return ray.intersectObject(mesh);
  });
  at.y = hits.length ? Math.max(...hits.map((hit) => hit.point.y)) : box.max.y;
  return at;
}

/** A part's pieces as they are once something in it has burnt out. `body` are those that aren't its legs. */
export function burntPieces(
  def: PartDef,
  burnt: readonly Burnt[] | undefined,
  pieces: readonly Piece[],
  body: readonly Piece[],
  pins: readonly THREE.Vector3[],
): Piece[] {
  if (!burnt?.length) return [...pieces];
  if (!FLAT.has(def.kind))
    return pieces.map((p) =>
      body.includes(p)
        ? {
            ...p,
            key: `${p.key}-burnt`,
            material: Array.isArray(p.material) ? p.material.map(sooty) : sooty(p.material),
          }
        : p,
    );

  return [
    ...pieces,
    ...burnt.map(({ pin }): Piece => {
      const size = pin === undefined ? WHOLE : PIN;
      const at = burntSpot(body, pins, pin);
      return {
        key: `crater-${size}`,
        geometry: cached(`crater-${size}`, () =>
          new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2).translate(0, 0.06, 0),
        ),
        material: craterMaterial(),
        matrix: new THREE.Matrix4().makeTranslation(at),
      };
    }),
  ];
}
