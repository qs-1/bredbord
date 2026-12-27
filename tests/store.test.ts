import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoc, emptyDoc, type CircuitDoc } from '../src/engine/circuit';
import { DOC_VERSION } from '../src/engine/document';
import { Store } from '../src/app/store';

const KEY = 'breadboard-sim/doc';

/** A browser's localStorage, with a switch to make it full. */
function fakeStorage() {
  const items = new Map<string, string>();
  return {
    full: false,
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem(k: string, v: string) {
      if (this.full) throw new DOMException('full', 'QuotaExceededError');
      items.set(k, v);
    },
    removeItem: (k: string) => void items.delete(k),
  };
}

let storage: ReturnType<typeof fakeStorage>;

beforeEach(() => {
  vi.useFakeTimers();
  storage = fakeStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** One undoable edit, then long enough for the autosave to go out. */
function edit(store: Store, name: string): void {
  store.update((doc) => {
    doc.name = name;
  });
  vi.advanceTimersByTime(1000);
}

const saved = (): unknown => JSON.parse(storage.items.get(KEY) ?? 'null');

describe('autosave', () => {
  it('saves edits and picks them up next time', () => {
    edit(new Store(), 'mine');
    const again = new Store();
    expect(again.doc.name).toBe('mine');
    expect(again.loadProblem).toBeNull();
  });

  it('starts empty, with nothing to warn about, when nothing is saved', () => {
    const store = new Store();
    expect(store.doc.parts).toEqual([]);
    expect(store.loadProblem).toBeNull();
  });

  const unreadable: [string, string][] = [
    ['damaged', '{"version": 1, "boards": ['],
    ['saved by a newer version', JSON.stringify({ ...emptyDoc(), version: DOC_VERSION + 1 })],
    [
      'opened with a part this version doesn’t know',
      JSON.stringify({ ...emptyDoc(), parts: [{ id: 'p1', def: 'flux-capacitor', pins: [] }] }),
    ],
  ];
  for (const [what, raw] of unreadable) {
    it(`leaves a saved circuit alone when it is ${what}`, () => {
      storage.items.set(KEY, raw);
      const store = new Store();
      expect(store.loadProblem).toMatch(/saved in this browser/);
      edit(store, 'scratch');
      expect(storage.items.get(KEY)).toBe(raw);
    });
  }

  it('resumes once the user moves on to another circuit', () => {
    const raw = '{"version": 1, "boards": [';
    storage.items.set(KEY, raw);
    const store = new Store();
    store.replace({ ...emptyDoc(), name: 'fresh start' });
    vi.advanceTimersByTime(1000);
    expect(saved()).toMatchObject({ name: 'fresh start' });
    edit(store, 'carried on');
    expect(saved()).toMatchObject({ name: 'carried on' });
  });

  it('says once when storage is full, and again only after it has worked in between', () => {
    const store = new Store();
    const failed = vi.fn();
    store.onSaveFailed = failed;
    storage.full = true;
    edit(store, 'a');
    edit(store, 'b');
    expect(failed).toHaveBeenCalledTimes(1);
    storage.full = false;
    edit(store, 'c');
    expect(saved()).toMatchObject({ name: 'c' });
    storage.full = true;
    edit(store, 'd');
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it('never touches storage for a document it was handed (the landing page)', () => {
    const store = new Store({ ...emptyDoc(), name: 'demo' });
    edit(store, 'demo, edited');
    expect(storage.items.size).toBe(0);
    store.replace(emptyDoc());
    vi.advanceTimersByTime(1000);
    expect(storage.items.size).toBe(0);
  });
});

describe('undo and redo', () => {
  /** A battery, a probe and one of each instrument, set as they come. */
  function bench(): CircuitDoc {
    const at = (hole: string) => ({ board: 'b1', hole });
    return {
      ...createDoc(),
      name: 'Bench',
      parts: [{ id: 'p1', def: 'battery-9v', pins: [at('T+1'), at('T-1')] }],
      probes: [{ id: 'p2', at: at('a1') }],
      supplies: [{ id: 's1', x: 0, z: 100, volts: 5, limit: 1 }],
      meters: [{ id: 'm1', x: 100, z: 100, mode: 'dcv' }],
      scopes: [{ id: 'o1', x: 200, z: 100, timebase: 0.1, voltsPerDiv: 2, off2: true }],
      generators: [{ id: 'g1', x: 300, z: 100, wave: 'sine', hz: 1000, volts: 5, offset: 0 }],
      nextId: 10,
    };
  }
  const wire = (doc: CircuitDoc): void =>
    void doc.wires.push({
      id: `w${doc.nextId++}`,
      a: { board: 'b1', hole: 'a5' },
      b: { board: 'b1', hole: 'a9' },
      color: 'red',
    });
  const quiet = { history: false };

  it('leave what was set without history as it is', () => {
    const store = new Store(bench());
    store.update(wire);
    store.update((doc) => {
      doc.parts[0].around = { charge: 40 };
      doc.probes![0].break = 'rise';
      doc.supplies![0].volts = 9;
      doc.meters![0].mode = 'ohm';
      const scope = doc.scopes![0];
      scope.timebase = 1;
      scope.trigger = { source: 'CH1', edge: 'fall', mode: 'normal' };
      delete scope.off2;
      doc.generators![0].hz = 50;
      doc.name = 'Named elsewhere';
    }, quiet);
    const { wires: _, nextId: __, ...set } = structuredClone(store.doc);
    const same = (wires: number): void => {
      expect(store.doc).toMatchObject(set);
      expect(store.doc.scopes![0]).not.toHaveProperty('off2');
      expect(store.doc.wires).toHaveLength(wires);
    };
    store.undo();
    same(0);
    store.redo();
    same(1);
    store.undo();
    // For good, whatever is done next.
    store.update(wire);
    store.undo();
    same(0);
  });

  it('keep what was set since something was undone, when it’s done again', () => {
    const store = new Store(bench());
    store.update(wire);
    store.undo();
    store.update((doc) => void (doc.scopes![0].timebase = 1), quiet);
    store.redo();
    expect(store.doc.wires).toHaveLength(1);
    expect(store.doc.scopes![0].timebase).toBe(1);
  });

  it('keep it for something taken off since, and brought back', () => {
    const store = new Store(bench());
    store.update(wire);
    store.update((doc) => void (doc.supplies![0].volts = 12), quiet);
    store.update((doc) => void (doc.supplies = []));
    store.undo();
    store.undo();
    expect(store.doc.supplies).toEqual([{ id: 's1', x: 0, z: 100, volts: 12, limit: 1 }]);
  });

  it('take back a setting that was an edit, and only that', () => {
    const store = new Store(bench());
    store.update((doc) => void (doc.supplies![0].volts = 9));
    store.undo();
    expect(store.doc.supplies![0].volts).toBe(5);
    store.redo();
    expect(store.doc.supplies![0].volts).toBe(9);
    // Its other knob is turned by hand.
    store.update((doc) => void (doc.supplies![0].limit = 2), quiet);
    store.undo();
    expect(store.doc.supplies![0]).toMatchObject({ volts: 5, limit: 2 });
  });

  it('take back the whole of a drag, though only its first step is in the history', () => {
    const store = new Store(bench());
    const to = (x: number) => (doc: CircuitDoc) => {
      doc.meters![0].x = x;
      doc.parts[0].pins = [
        { board: 'b1', hole: `T+${x}` },
        { board: 'b1', hole: `T-${x}` },
      ];
    };
    store.update(to(2));
    store.update(to(3), quiet);
    store.undo();
    expect(store.doc.meters).toEqual(bench().meters);
    expect(store.doc.parts[0].pins).toEqual(bench().parts[0].pins);
    store.redo();
    expect(store.doc.meters![0].x).toBe(3);
  });
});
