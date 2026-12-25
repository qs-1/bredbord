// The desk and its tools with nothing drawn: the real scene behind them, looked straight down on, so a test can point at
// a hole, click it and press keys as somebody would.

import * as THREE from 'three';
import { SceneSync } from '../../src/app/scene-sync';
import type { Simulation } from '../../src/app/simulation';
import { Store } from '../../src/app/store';
import { Tools } from '../../src/app/tools/tools';
import type { CircuitDoc, HoleRef } from '../../src/engine/circuit';
import type { View } from '../../src/view/view';
import { usePage } from './page';

type Listener = (e: never) => void;

export function useDesk(): void {
  usePage();
  const element = () => ({ style: {}, className: '', hidden: false, append: () => {}, width: 1, height: 1 });
  const { createElement } = document;
  Object.assign(document, {
    body: element(),
    createElement: (tag: string) => (tag === 'canvas' ? createElement.call(document, tag) : element()),
  });
  Object.assign(globalThis, {
    window: { addEventListener: () => {}, removeEventListener: () => {} },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  });
}

/** With `doc` on it, or, without, what the browser's storage has, which it then saves to. */
export function desk(doc?: CircuitDoc) {
  const store = new Store(doc);
  const nothing = () => {};
  const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 5000);
  camera.position.set(0, 500, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const pointer = new THREE.Vector3();
  const seen = { centred: null as THREE.Vector3 | null };
  const view = new Proxy(
    {
      world: new THREE.Group(),
      overlay: new THREE.Group(),
      camera,
      is2D: false,
      // Straight down at where the pointer is, so nothing stands in the way of anything.
      rayFrom: () => new THREE.Ray(pointer.clone().setY(400), new THREE.Vector3(0, -1, 0)),
      turnShadows: (lay: (() => void) | null) => lay?.(),
      coveredRight: () => 0,
      coveredBottom: () => 0,
      // Near enough to tell one hole from the next with a finger.
      mmPerPixel: () => 0.05,
      centreOn: (at: THREE.Vector3) => (seen.centred = at),
    },
    { get: (t, k) => (k in t ? t[k as keyof typeof t] : nothing) },
  ) as unknown as View;
  const sync = new SceneSync(view, store);
  const listeners = new Map<string, Listener>();
  const box = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
  const canvas = {
    style: {},
    classList: { add: nothing, remove: nothing, toggle: nothing },
    addEventListener: (type: string, fn: Listener) => void listeners.set(type, fn),
    setPointerCapture: nothing,
    getBoundingClientRect: () => box,
  } as unknown as HTMLCanvasElement;
  // Switched off, with nothing to say.
  const result = new Proxy({ live: false, problems: [] }, { get: (t, k) => (k in t ? t[k as 'live'] : new Map()) });
  const sim = new Proxy({ result }, { get: (t, k) => (k in t ? t[k as 'result'] : nothing) }) as unknown as Simulation;
  const tools = new Tools(view, store, sync, sim, canvas);
  const said: string[] = [];
  tools.toast = (text) => void said.push(text);
  const send = (type: string, e: object = {}): void =>
    listeners.get(type)!({
      clientX: 400,
      clientY: 300,
      button: 0,
      buttons: 0,
      pointerId: 1,
      pointerType: 'mouse',
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      preventDefault: nothing,
      ...e,
    } as never);
  const at = (hole: string, board = store.doc.boards[0].id): THREE.Vector3 => sync.holeWorld({ board, hole })!;
  return {
    store,
    view,
    sync,
    tools,
    said,
    seen,
    /** Puts the pointer over a hole of the first board, or some other, or anywhere on the desk. */
    point(to: string | THREE.Vector3, board?: string): void {
      pointer.copy(typeof to === 'string' ? at(to, board) : to);
      send('pointermove');
    },
    click(e: object = {}): void {
      send('pointerdown', { buttons: 1, ...e });
      send('pointerup', e);
    },
    /** From one place to another with the button, or a finger, down. */
    drag(from: string | THREE.Vector3, to: THREE.Vector3, e: object = {}): void {
      pointer.copy(typeof from === 'string' ? at(from) : from);
      send('pointermove', e);
      send('pointerdown', { buttons: 1, ...e });
      pointer.copy(to);
      for (const clientX of [430, 460]) send('pointermove', { buttons: 1, clientX, ...e });
      send('pointerup', { clientX: 460, ...e });
    },
    /** A finger taps where the pointer was put. */
    tap(): void {
      const finger = { pointerType: 'touch', pointerId: 7 };
      send('pointerdown', { buttons: 1, ...finger });
      send('pointerup', finger);
      send('pointerleave', finger);
    },
    /** The pointer goes off the desk, onto a card. */
    leave: () => send('pointerleave'),
    key(key: string, ctrlKey = false, target: object | null = null): void {
      (tools as unknown as { onKeyDown(e: object): void }).onKeyDown({
        key,
        code: '',
        ctrlKey,
        target,
        preventDefault: nothing,
      });
    },
  };
}

/** The holes a part or a wire is in, as text. */
export const holesOf = (x: { pins: readonly HoleRef[] } | { a: HoleRef; b: HoleRef }): string =>
  ('pins' in x ? x.pins : [x.a, x.b]).map((r) => r.hole).join(' ');
