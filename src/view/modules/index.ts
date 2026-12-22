// How each module looks, by the part's id, and putting it on the desk. What a module is made of is in kit.ts.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../../engine/breadboard';
import type { Id } from '../../engine/circuit';
import type { ModuleDef } from '../../engine/parts';
import type { Piece } from '../batcher';
import { setSpillLights, type SpillLight } from '../grounding';
import { boxObstacle, type Obstacle } from '../routing';
import { cached, centroid, placement } from '../solids';
import type { Going, Live, ModuleModel } from './kit';
import { OLED } from './oled';

export const MODULE_VIEWS: Readonly<Record<string, ModuleModel>> = {
  'oled-ssd1306': OLED,
};

/**
 * Where it stands: its first pin to its left along the row. One across the channel stands with its middle over it,
 * its first pins along the front.
 */
function standing(def: ModuleDef, pins: readonly THREE.Vector3[]): THREE.Matrix4 {
  const { across } = def;
  const front = across ? pins[across.legs.filter((leg) => leg <= across.pins / 2).length - 1] : pins[pins.length - 1];
  return placement(pins[0], front, centroid(pins));
}

/** The control of a module that a ray meets first, by name, or null. */
export function moduleControlAt(def: ModuleDef, pins: readonly THREE.Vector3[], ray: THREE.Ray): string | null {
  const { controls } = MODULE_VIEWS[def.id];
  if (!controls) return null;
  const local = ray.clone().applyMatrix4(standing(def, pins).invert());
  let [name, near]: [string | null, number] = [null, Infinity];
  const at = new THREE.Vector3();
  for (const { name: control, room } of controls) {
    const box = new THREE.Box3(
      new THREE.Vector3(room.x0, room.bottom ?? 0, room.z0),
      new THREE.Vector3(room.x1, room.top, room.z1),
    );
    const far = local.intersectBox(box, at)?.distanceTo(local.origin) ?? Infinity;
    if (far < near) [name, near] = [control, far];
  }
  return name;
}

export function modulePieces(def: ModuleDef, pins: readonly THREE.Vector3[]): Piece[] {
  const matrix = standing(def, pins);
  return MODULE_VIEWS[def.id].shapes.map(({ name, geometry, material }) => {
    const key = `${def.id}-${name}`;
    return {
      key,
      geometry: cached(key, geometry),
      material: typeof material === 'function' ? material() : material,
      matrix,
    };
  });
}

export function moduleObstacles(def: ModuleDef, pins: readonly THREE.Vector3[]): Obstacle[] {
  const c = centroid(pins);
  // Turned round, it reaches out the other way.
  const way = Math.sign(new THREE.Vector3(1, 0, 0).transformDirection(standing(def, pins)).x) || 1;
  return MODULE_VIEWS[def.id].rooms.map(({ x0, x1, z0, z1, top, bottom = 0 }) => {
    const [ax, bx] = [c.x + way * x0, c.x + way * x1];
    const [az, bz] = [c.z + way * z0, c.z + way * z1];
    return boxObstacle(Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz), H + top, H + bottom);
  });
}

export interface ModuleItem extends Going {
  id: Id;
  def: string;
  /** Where it stands on the desk. */
  matrix: THREE.Matrix4;
}

/** What moves and lights up on the modules on the desk. */
export class ModuleViews {
  readonly group = new THREE.Group();
  private readonly views = new Map<Id, { def: string; live: Live; frame: THREE.Group }>();

  /** Brings them all up to date; true if anything looks different. */
  update(items: readonly ModuleItem[]): boolean {
    let changed = false;
    const seen = new Set<Id>();
    for (const item of items) {
      const make = MODULE_VIEWS[item.def]?.live;
      if (!make) continue;
      seen.add(item.id);
      let view = this.views.get(item.id);
      if (view && view.def !== item.def) {
        this.drop(item.id);
        view = undefined;
      }
      if (!view) {
        const frame = new THREE.Group();
        frame.matrixAutoUpdate = false;
        view = { def: item.def, live: make(), frame };
        frame.add(view.live.object);
        this.group.add(frame);
        this.views.set(item.id, view);
        changed = true;
      }
      if (!view.frame.matrix.equals(item.matrix)) {
        view.frame.matrix.copy(item.matrix);
        view.frame.matrixWorldNeedsUpdate = true;
        changed = true;
      }
      if (view.live.update(item)) changed = true;
    }
    for (const id of this.views.keys())
      if (!seen.has(id)) {
        this.drop(id);
        changed = true;
      }
    if (changed) setSpillLights(this.lights(), 'modules');
    return changed;
  }

  private lights(): SpillLight[] {
    return [...this.views.values()].flatMap(({ live, frame }) =>
      (live.lights?.() ?? []).map((light) => ({ ...light, at: light.at.clone().applyMatrix4(frame.matrix) })),
    );
  }

  private drop(id: Id): void {
    const view = this.views.get(id)!;
    this.group.remove(view.frame);
    view.live.dispose();
    this.views.delete(id);
  }
}
