// A small light at every logic pin of every chip, while a circuit's electricity is showing: lit for high, dark for
// low, and half lit in between or while it changes faster than can be seen.

import * as THREE from 'three';

export type PinLevel = 'high' | 'low' | 'half' | 'nothing';

const RADIUS = 0.42;
const COLOR: Readonly<Record<PinLevel, THREE.Color>> = {
  high: new THREE.Color(0xffe07a),
  half: new THREE.Color(0x9c7f36),
  low: new THREE.Color(0x0f1012),
  // The grey of a wire that's on nothing.
  nothing: new THREE.Color(0xc9c5bc),
};

export class PinLights {
  readonly group = new THREE.Group();
  private lights: THREE.InstancedMesh | null = null;
  private rims: THREE.InstancedMesh | null = null;
  private shown: PinLevel[] = [];

  /** Puts a light at each of these places, all dark; none takes them all away. */
  place(spots: readonly THREE.Vector3[]): void {
    for (const mesh of [this.lights, this.rims]) {
      mesh?.removeFromParent();
      mesh?.dispose();
    }
    this.lights = this.rims = null;
    this.shown = spots.map(() => 'low');
    if (!spots.length) return;
    lens ??= flat(new THREE.CircleGeometry(RADIUS, 16));
    // Dark, one can still be made out on a black chip.
    rim ??= flat(new THREE.RingGeometry(RADIUS, RADIUS + 0.1, 16));
    this.lights = new THREE.InstancedMesh(lens, lensMaterial, spots.length);
    this.rims = new THREE.InstancedMesh(rim, rimMaterial, spots.length);
    const at = new THREE.Matrix4();
    spots.forEach((p, i) => {
      at.makeTranslation(p.x, p.y, p.z);
      this.lights!.setMatrixAt(i, at);
      this.rims!.setMatrixAt(i, at);
      this.lights!.setColorAt(i, COLOR.low);
    });
    this.group.add(this.lights, this.rims);
  }

  /** Lights the `i`th for `level`. True if that changed anything. */
  show(i: number, level: PinLevel): boolean {
    if (!this.lights || this.shown[i] === level || i >= this.shown.length) return false;
    this.shown[i] = level;
    this.lights.setColorAt(i, COLOR[level]);
    this.lights.instanceColor!.needsUpdate = true;
    return true;
  }

  get levels(): readonly PinLevel[] {
    return this.shown;
  }
}

const flat = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => geometry.rotateX(-Math.PI / 2);
let lens: THREE.BufferGeometry | null = null;
let rim: THREE.BufferGeometry | null = null;
const lensMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
const rimMaterial = new THREE.MeshBasicMaterial({ color: 0x6b675f });
