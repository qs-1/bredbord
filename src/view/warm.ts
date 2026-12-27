// Asking for shaders before they're needed. The browser makes them several at once and off the page's own thread, as long
// as nothing waits for one: whatever is drawn first with a shader that isn't ready stands still until it is.
//
// three.js keeps a shader for each way it's used: by what it's drawn into, by which lights there are, and by whether
// it's for many copies of a thing. So each is asked for here just as it will be used. One that's missed, or asked for
// wrongly, only means a wait on the first frame: `renderer.info.programs` has them all, before and after it.

import * as THREE from 'three';

/** Asks for the shaders `things` need, drawn into `into` as `camera` sees them, in the light of `scene`. */
export function ask(
  renderer: THREE.WebGLRenderer,
  things: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Scene,
  into: THREE.WebGLRenderTarget,
): Promise<unknown> {
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(into);
  const asked = renderer.compileAsync(things, camera, scene);
  renderer.setRenderTarget(before);
  return asked;
}

/**
 * Asks the graphics card what each shader takes, once they're made. three.js asks as each is first used, and the card
 * answers when it has done everything it was given before that: a long wait in the middle of painting the first shadows.
 */
export function meet(renderer: THREE.WebGLRenderer): void {
  for (const p of renderer.info.programs ?? []) {
    p.getUniforms();
    p.getAttributes();
  }
}

const like = (o: THREE.Mesh, material: THREE.Material): THREE.Mesh => {
  if (!(o instanceof THREE.InstancedMesh)) return new THREE.Mesh(o.geometry, material);
  const many = new THREE.InstancedMesh(o.geometry, material, 1);
  many.instanceColor = o.instanceColor;
  return many;
};

/** A thing of each kind there is in `scene`, `kind` telling them apart, wearing what `wear` gives it. */
function oneOfEach(
  scene: THREE.Scene,
  kind: (o: THREE.Mesh, m: THREE.Material) => unknown[],
  wear: (o: THREE.Mesh, m: THREE.Material) => THREE.Material,
): THREE.Group {
  const kinds = new Map<string, THREE.Mesh>();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.castShadow) return;
    for (const m of [o.material].flat() as THREE.Material[]) {
      const many = o instanceof THREE.InstancedMesh;
      const key = [many, many && !!o.instanceColor, ...kind(o, m)].join();
      if (!kinds.has(key)) kinds.set(key, like(o, wear(o, m)));
    }
  });
  const all = new THREE.Group();
  // One at a time: three.js calls it an error to be given none, as on an empty desk.
  for (const mesh of kinds.values()) all.add(mesh);
  return all;
}

/** What casts a shadow in `scene`, a thing of each kind, wearing `material`. */
export const wearing = (scene: THREE.Scene, material: THREE.Material): THREE.Group =>
  oneOfEach(
    scene,
    () => [],
    () => material.clone(),
  );

/** The side of a thing that three.js draws into a shadow map. */
const SHADED = {
  [THREE.FrontSide]: THREE.BackSide,
  [THREE.BackSide]: THREE.FrontSide,
  [THREE.DoubleSide]: THREE.DoubleSide,
};

/** What casts a shadow in `scene`, a thing of each kind, as three.js draws them into a shadow map. */
export const casters = (scene: THREE.Scene): THREE.Group =>
  oneOfEach(
    scene,
    (o, m) => [o.customDepthMaterial?.uuid, 'map' in m && !!m.map, m.shadowSide ?? SHADED[m.side]],
    (o, m) => {
      const depth = o.customDepthMaterial ?? new THREE.MeshDepthMaterial();
      depth.side = m.shadowSide ?? SHADED[m.side];
      if (!o.customDepthMaterial && 'map' in m) (depth as THREE.MeshDepthMaterial).map = m.map as THREE.Texture | null;
      return depth;
    },
  );
