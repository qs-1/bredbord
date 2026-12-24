import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SceneSync } from '../src/app/scene-sync';
import { Store } from '../src/app/store';
import type { CircuitDoc } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import type { View } from '../src/view/view';
import { usePage } from './helpers/page';

usePage();

const example = (name: string): CircuitDoc => {
  const r = readDoc(JSON.parse(readFileSync(`src/app/examples/${name}.breadboard.json`, 'utf8')));
  if ('error' in r) throw new Error(r.error);
  return r.doc;
};

/** The desk with a circuit on it, and what the view says when it's switched between 2D and 3D. */
function desk(doc: CircuitDoc) {
  let mode: (is2D: boolean) => void = () => {};
  let turn: (tipped: number, done: boolean) => void = () => {};
  const view = {
    is2D: false,
    world: new THREE.Group(),
    onMode: (fn: typeof mode) => (mode = fn),
    onTurn: (fn: typeof turn) => (turn = fn),
    turnShadows: (lay: (() => void) | null) => lay?.(),
    newCircuit: () => {},
    invalidate: () => {},
    setShadowBounds: () => {},
    invalidateShadows: () => {},
    redrawLamp: () => {},
  };
  const store = new Store(doc);
  const sync = new SceneSync(view as unknown as View, store);
  const to = (is2D: boolean): void => {
    view.is2D = is2D;
    mode(is2D);
    for (const k of [0.3, 0.7]) turn(is2D ? k : 1 - k, false);
    turn(is2D ? 1 : 0, true);
  };
  return { sync, to, store, mode: (is2D: boolean) => mode(is2D), turn: (k: number, done = false) => turn(k, done) };
}

const drawn = (sync: SceneSync) =>
  sync.wires as unknown as {
    before: unknown;
    swinging: Map<string, unknown>;
  };

describe('switching between 2D and 3D', () => {
  it('leaves the wires on the boards as they are, and bends only the leads', () => {
    const doc = example('fuzz-pedal');
    const { sync, to } = desk(doc);
    const boards = new Set(doc.boards.map((b) => b.id));
    const leads = doc.wires.filter((w) => !boards.has(w.a.board) || !boards.has(w.b.board)).map((w) => w.id);
    const entries = () => new Map((sync.wires as unknown as { entries: Map<string, object> }).entries);
    const before = entries();
    expect(leads.length).toBeGreaterThan(3);
    expect(before.size).toBeGreaterThan(leads.length);

    // For the 8-bit computer, laying its wires out again held the switch up for half a second.
    const { router } = sync.wires as unknown as { router: { dressed: object } };
    const dressed = router.dressed;
    for (const is2D of [true, false]) {
      to(is2D);
      expect(router.dressed).toBe(dressed);
      const now = entries();
      for (const [id, e] of before) if (!leads.includes(id)) expect(now.get(id)).toBe(e);
      for (const id of leads) expect(now.get(id)).not.toBe(before.get(id));
    }
  });

  it('leaves no wire swinging if the last instrument is taken away on the way', () => {
    const doc = example('fuzz-pedal');
    const { sync, store, mode, turn } = desk(doc);
    mode(true);
    turn(0.4);
    store.update((d) => {
      const boards = new Set(d.boards.map((b) => b.id));
      d.wires = d.wires.filter((w) => boards.has(w.a.board) && boards.has(w.b.board));
      d.supplies = d.scopes = d.generators = d.meters = [];
    });
    turn(1, true);
    expect(drawn(sync).before).toBeNull();
    // One changed later is drawn with the rest.
    store.update((d) => void (d.wires[0].color = d.wires[0].color === 'blue' ? 'red' : 'blue'));
    expect(drawn(sync).swinging.size).toBe(0);
  });
});
