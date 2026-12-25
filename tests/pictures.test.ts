import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { expect, it } from 'vitest';
import { FlatCamera } from '../src/view/flat-camera';
import { View } from '../src/view/view';

/** As much of the 3D view as moves the camera, with no graphics card. */
function view3D(): View {
  const camera = new FlatCamera(32, 1.6, 2, 9000);
  const controls = new OrbitControls(camera);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0, 1, 2);
  const view = Object.create(View.prototype) as View;
  const parts = {
    ...{ camera, controls, scene, canvas: { clientWidth: 1600, clientHeight: 1000 }, contents: new THREE.Box3() },
    ...{ key: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(), background: new THREE.Color() },
    ...{ desk: null, grounding: null, lamp: 1, turned: 0, turning: null, flat: false, tween: null, glide: null },
    ...{ modeListeners: new Set(), turnListeners: new Set(), cameraListeners: new Set() },
    ...{
      wheelZooms: true,
      coveredRight: () => 0,
      coveredBottom: () => 0,
      coveredLeft: () => 0,
      coveredTop: () => 0,
      picture: () => 'a picture',
    },
  };
  Object.assign(view, parts);
  controls.addEventListener('change', () => (view as unknown as { syncProjection(): void }).syncProjection());
  camera.position.set(120, 200, 260);
  controls.target.set(40, 8.5, 10);
  controls.update();
  return view;
}

it('a picture taken in 3D leaves everyone knowing where the camera is afterwards', () => {
  const view = view3D();
  const { camera } = view as unknown as { camera: THREE.Camera };
  const at = (): string => [...camera.position, ...camera.quaternion].map((v) => Number(v).toFixed(2)).join();
  const before = at();
  let known = before;
  view.onTurn(() => (known = at()));
  view.onCameraChange(() => (known = at()));
  const box = new THREE.Box3(new THREE.Vector3(-90, 0, -30), new THREE.Vector3(90, 10, 30));
  expect(view.pictureAbove(() => box)).toBe('a picture');
  expect(at()).toBe(before);
  expect(known).toBe(before);
  expect(view.is2D).toBe(false);
});
