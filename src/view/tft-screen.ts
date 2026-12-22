// The live picture on each TFT module: a 160 × 128 texture laid over the panel's glass, lit by
// itself (it's a backlit screen), dark when the module is off or nothing drives it.

import * as THREE from 'three';
import type { Id } from '../engine/circuit';
import { TFT_H as SCREEN_H, TFT_W as SCREEN_W } from '../engine/sim/tft';
import { tftScreenGeometry } from './components';
import { screenLights, setSpillLights, type SpillLight } from './grounding';

export interface TftItem {
  id: Id;
  matrix: THREE.Matrix4;
  /** The picture to show, or null for a blank screen. */
  frame: { rgba: Uint8Array; seq: number } | null;
  /** How brightly the backlight is lit, 0–1. */
  backlight: number;
}

interface Screen {
  mesh: THREE.Mesh;
  texture: THREE.DataTexture;
  material: THREE.MeshBasicMaterial;
  key: string;
}

let geometry: THREE.BufferGeometry | null = null;
const TFT_MIDDLE = new THREE.Vector3(0, 6.5, 22.5);
const ALONG = new THREE.Vector3(0, 0, 11);

/** The colour a picture throws on what's round it, from a sprinkling of its pixels. */
function average(rgba: Uint8Array, backlight: number): THREE.Color {
  let [r, g, b, n] = [0, 0, 0, 0];
  for (let i = 0; i < rgba.length; i += 4 * 97) {
    r += rgba[i];
    g += rgba[i + 1];
    b += rgba[i + 2];
    n++;
  }
  const k = 1 / (255 * n);
  return new THREE.Color().setRGB(r * k, g * k, b * k, THREE.SRGBColorSpace).multiplyScalar(1.1 * backlight);
}

export class TftScreens {
  readonly group = new THREE.Group();
  private readonly screens = new Map<Id, Screen>();

  /** Brings every screen up to date; true if anything on them changed. */
  update(items: readonly TftItem[]): boolean {
    let changed = false;
    const seen = new Set<Id>();
    const lights: SpillLight[] = [];
    for (const item of items) {
      seen.add(item.id);
      if (item.backlight > 0.03 && item.frame)
        lights.push(...screenLights(item.matrix, TFT_MIDDLE, ALONG, average(item.frame.rgba, item.backlight), 80));
      let screen = this.screens.get(item.id);
      if (!screen) {
        screen = this.make();
        this.screens.set(item.id, screen);
        this.group.add(screen.mesh);
        changed = true;
      }
      if (!screen.mesh.matrix.equals(item.matrix)) {
        screen.mesh.matrix.copy(item.matrix);
        screen.mesh.matrixWorldNeedsUpdate = true;
        changed = true;
      }
      const lit = Math.round(Math.min(1, item.backlight) * 16) / 16;
      const key = `${item.frame?.seq ?? -1}|${lit}`;
      if (key === screen.key) continue;
      screen.key = key;
      changed = true;
      screen.mesh.visible = lit > 0;
      // With no picture the backlight still shows through the panel as a faint glow.
      const data = screen.texture.image.data as Uint8Array;
      if (item.frame) data.set(item.frame.rgba);
      else data.fill(255);
      screen.texture.needsUpdate = true;
      screen.material.color.setScalar(item.frame ? lit : 0.12 * lit);
    }
    for (const [id, screen] of this.screens)
      if (!seen.has(id)) {
        this.group.remove(screen.mesh);
        screen.texture.dispose();
        screen.material.dispose();
        this.screens.delete(id);
        changed = true;
      }
    if (changed) setSpillLights(lights, 'tft');
    return changed;
  }

  private make(): Screen {
    geometry ??= tftScreenGeometry(0.1);
    const texture = new THREE.DataTexture(new Uint8Array(SCREEN_W * SCREEN_H * 4), SCREEN_W, SCREEN_H);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    return { mesh, texture, material, key: '' };
  }
}
