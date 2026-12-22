// The room the desk is in, as far as anything on it can tell: what metal and shiny plastic reflect, and
// the soft light from everywhere but the lamp. A photographer's set-up: a big soft light overhead, a tall
// window to the left, a cool strip behind, and dark between them, since metal only looks like metal with
// both light and dark to reflect. Seen from above, a part's sides reflect the desk in front of them, so
// the floor of the room is as bright as the desk is.

import * as THREE from 'three';

function panel(w: number, h: number, at: [number, number, number], color: number, bright: number): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  material.color.setHex(color).multiplyScalar(bright);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  mesh.position.set(...at);
  mesh.lookAt(0, 0, 0);
  return mesh;
}

/** The walls, floor and ceiling: one colour for each height, blended. */
function walls(): THREE.Mesh {
  const g = new THREE.SphereGeometry(20, 48, 32);
  const y = g.attributes.position;
  const colors = new Float32Array(y.count * 3);
  const stops: [number, THREE.Color, number][] = [
    [-1, new THREE.Color(0xe9e2d4), 0.8],
    [-0.25, new THREE.Color(0xe9e2d4), 0.85],
    [-0.02, new THREE.Color(0xd8d2c8), 0.42],
    [0.12, new THREE.Color(0xc9ccd2), 0.2],
    [0.55, new THREE.Color(0xe4e8ee), 0.42],
    [1, new THREE.Color(0xffffff), 0.8],
  ];
  const c = new THREE.Color();
  for (let i = 0; i < y.count; i++) {
    const h = y.getY(i) / 20;
    const k = Math.max(
      1,
      stops.findIndex((s) => s[0] >= h - 1e-6),
    );
    const [a, b] = [stops[k - 1], stops[k]];
    const t = THREE.MathUtils.smoothstep(h, a[0], b[0]);
    c.copy(a[1]).multiplyScalar(a[2]).lerp(b[1].clone().multiplyScalar(b[2]), t);
    c.toArray(colors, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return new THREE.Mesh(
    g,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, toneMapped: false }),
  );
}

export function studio(): THREE.Scene {
  const s = new THREE.Scene();
  s.add(
    walls(),
    // Overhead, on the lamp's side.
    panel(9, 6, [-4.5, 11, 4.5], 0xfff8ec, 7),
    // The window.
    panel(3.2, 9, [-13, 5.5, -1], 0xf3f7ff, 4.5),
    // Behind, long and low: the edge along the top of anything rounded.
    panel(13, 1.6, [2, 7.5, -12], 0xe8f0ff, 5),
    // In front, dim and wide: a sheen on the near side of black parts, which face nothing else.
    panel(16, 4, [0, 4, 14], 0xfff6ea, 1.5),
    // A little warmth from the other side.
    panel(2.4, 5, [13, 4, 4], 0xffe9cf, 2.2),
  );
  return s;
}

export function disposeStudio(s: THREE.Scene): void {
  s.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
}
