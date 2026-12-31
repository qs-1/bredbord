import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { afterEach, expect, it, vi } from 'vitest';
import { FlatCamera } from '../src/view/flat-camera';
import { MOST_BYTES } from '../src/view/picture';
import { View } from '../src/view/view';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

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

/** A browser that makes `kinds` of picture (and a PNG for any other), so many bytes at the best quality. */
function browser(kinds: string[], bytes: number): void {
  const canvas = () => ({
    toDataURL: (type: string, quality = 1) => {
      const kind = kinds.includes(type) ? type : 'image/png';
      return `data:${kind};base64,${'A'.repeat(4 * Math.ceil((bytes * (kind === 'image/png' ? 5 : quality)) / 3))}`;
    },
  });
  vi.stubGlobal('document', { createElement: canvas });
}
async function pictureIn(kinds: string[], bytes: number): Promise<{ kind: string; bytes: number }> {
  browser(kinds, bytes);
  const { pictureFile } = await import('../src/view/picture');
  const url = pictureFile(document.createElement('canvas'));
  return { kind: url.slice(5, url.indexOf(';')), bytes: atob(url.slice(url.indexOf(',') + 1)).length };
}

it('a picture is a WebP, or a JPEG in a browser that would give a PNG for one', async () => {
  expect((await pictureIn(['image/webp', 'image/jpeg'], 90_000)).kind).toBe('image/webp');
  vi.resetModules();
  expect((await pictureIn(['image/jpeg'], 90_000)).kind).toBe('image/jpeg');
});

it('a picture is never larger than an account takes', async () => {
  const large = await pictureIn(['image/webp', 'image/jpeg'], 500_000);
  expect(large.bytes).toBeLessThanOrEqual(MOST_BYTES);
  expect(large.bytes).toBeGreaterThan(MOST_BYTES / 2);
});

it('a picture taken in a small window is drawn as large as it’s kept, and the view goes back', () => {
  for (const [w, h, screen] of [
    [390, 700, 3],
    [800, 300, 1],
    [1920, 858, 1],
    [1920, 950, 2],
    [0, 0, 1],
  ]) {
    vi.stubGlobal('window', { devicePixelRatio: screen });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage: () => undefined }) }) });
    const before = Math.min(screen, 2);
    let ratio = before;
    let largest = before;
    const canvas = {
      clientWidth: w,
      clientHeight: h,
      get width() {
        return Math.floor(w * ratio);
      },
      get height() {
        return Math.floor(h * ratio);
      },
    };
    const view = Object.create(View.prototype) as View;
    const renderer = {
      getPixelRatio: () => ratio,
      setPixelRatio: (r: number) => (largest = Math.max(largest, (ratio = r))),
    };
    const nothing = (): void => undefined;
    Object.assign(view, { canvas, renderer, grounding: null, turning: null, turnTo: nothing, draw: nothing });
    Object.assign(view, { lens: { hide: nothing }, invalidate: nothing });
    const { width, height } = view.snapshot();
    // The 4:3 middle of it.
    if (w) expect(Math.min(width, (height * 4) / 3)).toBeGreaterThanOrEqual(1198);
    // Out of sight it has no size, and isn't drawn any larger for that.
    else expect(largest).toBe(before);
    expect(ratio).toBe(before);
  }
});
