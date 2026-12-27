// The ghost of what's being pasted.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../../engine/breadboard';
import type { HoleRef } from '../../engine/circuit';
import { buildPart } from '../../view/components';
import { facingOf } from '../../view/facing';
import { owned, tube } from '../../view/geometry';
import { WIRE_RADIUS } from '../../view/wires';
import type { Fit } from './fit';
import type { GroupClip, PasteTarget } from './group';

/** How high (mm) over the board's top a pasted wire's ghost lies. */
const LIFT = 0.94;

/** Where a pasted leg or end stands: in its hole, or, where there's none, where it would be. */
const standsAt = (fit: Fit, ref: HoleRef | null, was: THREE.Vector3, t: PasteTarget): THREE.Vector3 =>
  (ref && fit.sync.holeWorld(ref)) ?? new THREE.Vector3(was.x + t.dx, was.y, was.z + t.dz);

/** Its parts, and its wires laid flat on the board. */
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
