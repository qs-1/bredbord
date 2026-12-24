// The ghosts of several copies about to be put down, those that fit and those that don't.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../../engine/breadboard';
import { buildPart } from '../../view/components';
import { facingOf } from '../../view/facing';
import { owned, tube } from '../../view/geometry';
import { ghostify } from '../../view/materials';
import { WIRE_RADIUS } from '../../view/wires';
import { standsAt } from './copies';
import type { Fit } from './fit';
import type { GroupClip, PasteTarget } from './group';

/** How high (mm) over the board's top a pasted wire's ghost lies. */
const LIFT = 0.94;

/** One copy: its parts, and its wires laid flat on the board. */
export function ghostOf(fit: Fit, clip: GroupClip, t: PasteTarget): THREE.Group {
  const group = new THREE.Group();
  clip.parts.forEach((p, k) => {
    const at = p.at.map((v, i) => standsAt(fit, t.parts[k][i] ?? null, v, t));
    const pins = at.flatMap((v) => fit.sync.holeNear(v.x, v.z) ?? []);
    const facing = facingOf(p.def, pins, at, fit.store.doc.boards);
    group.add(buildPart(p.def, at, { value: p.doc.value, state: p.doc.state, facing }, true));
  });
  clip.wires.forEach((w, k) => {
    const [a, b] = w.ends.map((e, i) =>
      e instanceof THREE.Vector3 ? standsAt(fit, t.wires[k][i], e, t) : fit.sync.holeWorld(e),
    );
    if (!a || !b) return;
    const bends = (w.points ?? []).map((p) => new THREE.Vector3(p.x + t.dx, H, p.z + t.dz));
    const path = [a, ...bends, b].map((v) => v.clone().setY(H + LIFT));
    group.add(new THREE.Mesh(owned(tube(path, WIRE_RADIUS, 8)), owned(new THREE.MeshStandardMaterial())));
  });
  return group;
}

/** All of them. The same shape many times over is drawn once with a place for each, or a grid of parts is a lot to draw. */
export function ghostsOf(fit: Fit, clip: GroupClip, targets: readonly PasteTarget[]): THREE.Group {
  const all = new THREE.Group();
  for (const good of [true, false]) {
    const shapes = new Map<THREE.BufferGeometry, THREE.Matrix4[]>();
    for (const t of targets) {
      if (!t.reason !== good) continue;
      const one = ghostOf(fit, clip, t);
      one.updateMatrixWorld(true);
      one.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const places = shapes.get(o.geometry) ?? [];
        shapes.set(o.geometry, places);
        places.push(o.matrixWorld.clone());
      });
    }
    const group = new THREE.Group();
    for (const [geometry, places] of shapes) {
      const mesh = new THREE.InstancedMesh(geometry, owned(new THREE.MeshStandardMaterial()), places.length);
      places.forEach((m, i) => mesh.setMatrixAt(i, m));
      group.add(mesh);
    }
    ghostify(group, good);
    all.add(group);
  }
  return all;
}
