import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneSync } from '../src/app/scene-sync';
import type { Simulation } from '../src/app/simulation';
import { Store } from '../src/app/store';
import type { Tools } from '../src/app/tools/tools';
import { occupancy, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';
import { lessonInfo } from '../src/lessons/list';
import { loadLesson } from '../src/lessons/load';
import { LessonPanel } from '../src/ui/lesson-panel';
import { FakeStorage } from './helpers/account';
import { desk, useDesk } from './helpers/desk';

/** As much of an element as the panel touches. */
class Node {
  className = '';
  hidden = false;
  disabled = false;
  href = '';
  innerHTML = '';
  scrollTop = 0;
  dataset: Record<string, string> = {};
  children: Node[] = [];
  private own = '';
  private click: ((e: object) => void) | null = null;
  readonly classList = {
    contains: (c: string) => this.className.split(' ').includes(c),
    toggle: (c: string, on = !this.classList.contains(c)) => {
      const rest = this.className.split(' ').filter((x) => x && x !== c);
      this.className = [...rest, ...(on ? [c] : [])].join(' ');
      return on;
    },
  };
  get textContent(): string {
    return this.own + this.children.map((c) => c.textContent).join(' ');
  }
  set textContent(text: string) {
    this.own = text;
    this.children = [];
  }
  append(...nodes: Node[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: Node[]): void {
    this.children = nodes;
  }
  addEventListener(_: string, fn: (e: object) => void): void {
    this.click = fn;
  }
  press(): void {
    if (!this.disabled && !this.hidden) this.click?.({ target: this });
  }
  setAttribute(): void {}
  remove(): void {}
  all(): Node[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
}

const h = (hole: string): HoleRef => ({ board: 'b1', hole });

/** A lesson on a desk that isn't there: its circuit in a store, run by the simulator when it changes. */
async function open(id: string, done = 0) {
  const lesson = (await loadLesson(id))!;
  const store = new Store(structuredClone(lesson.start));
  const sim = new Simulator();
  const at = { on: !lesson.off, conn: new Connectivity(store.doc), result: sim.snapshot() };
  const settle = (): void => {
    at.conn = new Connectivity(store.doc);
    sim.update(store.doc, at.conn, new Set(), at.on);
    at.result = sim.snapshot();
    panel.look();
  };
  const said: string[] = [];
  const did: [number, boolean][] = [];
  const opened: string[] = [];
  let lit: string[] = [];
  let close = 0;
  const panel: LessonPanel = new LessonPanel(
    {
      store,
      tools: {
        cancel: () => {},
        deselect: () => {},
        toggleRunning: () => {
          at.on = !at.on;
          settle();
        },
        showWhere: (holes: HoleRef[], parts: { id: string }[]) =>
          void (lit = [...holes.map((x) => x.hole), ...parts.map((p) => p.id)]),
      } as unknown as Tools,
      sync: {
        get connectivity() {
          return at.conn;
        },
        get occupancy() {
          return occupancy(store.doc);
        },
        covered: new Map(),
      } as unknown as SceneSync,
      sim: {
        get isOn() {
          return at.on;
        },
        get result() {
          return at.result;
        },
        get time() {
          return sim.time;
        },
        isPressed: () => false,
        isHeld: () => false,
      } as unknown as Simulation,
      toast: (text) => void said.push(text),
      did: (n, finished) => void did.push([n, finished]),
      open: (x) => void opened.push(x),
      close: () => void close++,
      sized: () => {},
    },
    lessonInfo(id)!,
    lesson,
    done,
  );
  store.subscribe(settle);
  const root = panel.root as unknown as Node;
  const change = (mutate: (doc: CircuitDoc) => void): void => store.update(mutate);
  settle();
  return {
    ...{ lesson, store, panel, said, did, opened, change },
    get lit() {
      return lit;
    },
    get closed() {
      return close;
    },
    get text() {
      return root.textContent;
    },
    /** The button that says so, or has it for a tip. */
    button: (name: string): Node =>
      root.all().find((n) => !n.children.length && n.textContent === name) ??
      root.all().find((n) => n.dataset.tip === name)!,
    power: (on: boolean): void => {
      at.on = on;
      settle();
    },
    put: (def: string, holes: string, value?: number): void =>
      change((doc) => {
        doc.parts.push({ id: `n${doc.nextId++}`, def, pins: holes.split(' ').map(h), ...(value ? { value } : {}) });
      }),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', new FakeStorage());
  vi.stubGlobal('document', { createElement: () => new Node() });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('The panel of a lesson', () => {
  it('ticks a step off by itself, says why it worked, and goes on when it’s told to', async () => {
    const l = await open('light');
    expect(l.text).toContain('1 of 4');
    expect(l.text).toContain(l.lesson.steps[0].say);
    expect(l.button('Next').disabled).toBe(true);
    l.power(true);
    expect(l.did).toEqual([[1, false]]);
    expect(l.text).toContain(l.lesson.steps[0].why);
    // It stays there to be read.
    expect(l.text).toContain('1 of 4');
    l.button('Next').press();
    expect(l.text).toContain('2 of 4');
    expect(l.text).not.toContain(l.lesson.steps[0].why);
  });

  it('goes back to a step that’s done, and no further on than the first that isn’t', async () => {
    const l = await open('light', 2);
    expect(l.text).toContain('3 of 4');
    l.panel.key('j', true);
    l.panel.key('j', true);
    l.panel.key('j', true);
    expect(l.text).toContain('1 of 4');
    expect(l.text).toContain(l.lesson.steps[0].why);
    for (let i = 0; i < 5; i++) l.panel.key('j', false);
    expect(l.text).toContain('3 of 4');
  });

  it('says what’s wrong only once it has stayed wrong for a moment', async () => {
    const l = await open('light', 1);
    l.put('led-red', 'c11 d11');
    expect(l.text).not.toContain('same strip');
    vi.advanceTimersByTime(300);
    l.panel.look();
    expect(l.text).not.toContain('same strip');
    vi.advanceTimersByTime(600);
    expect(l.text).toContain('same strip');
    // Put right before it's said, it never is.
    const other = await open('light', 1);
    other.put('led-red', 'c11 d11');
    other.change((doc) => void (doc.parts[1].pins = [h('c11'), h('c12')]));
    vi.advanceTimersByTime(2000);
    expect(other.text).not.toContain('same strip');
    expect(other.did).toEqual([[2, false]]);
  });

  it('lights up where the hint says, as the circuit is by then, and puts it out when the step’s done', async () => {
    const l = await open('light', 1);
    expect(l.lit).toEqual([]);
    l.panel.key('i', false);
    expect(l.lit).toEqual(['c11', 'c12']);
    expect(l.text).toContain(l.lesson.steps[1].hint);
    l.put('led-red', 'c20 c21');
    expect(l.lit).toEqual([]);
    expect(l.text).not.toContain(l.lesson.steps[1].hint);
    // The LED went somewhere else, so that's where the next one points.
    l.panel.key('j', false);
    l.panel.key('i', false);
    expect(l.lit[0]).toMatch(/^[abde]20$/);
    expect(l.lit[1]).toMatch(/^[TB]\+\d+$/);
    l.panel.destroy();
    expect(l.lit).toEqual([]);
  });

  it('ends with the next lesson to go to, and what comes after the last with none', async () => {
    const l = await open('light', 4);
    expect(l.text).toContain('Next: A button');
    l.button('Next: A button').press();
    expect(l.opened).toEqual(['button']);
    expect((await open('nano', 4)).text).toContain('That was the last lesson');
  });

  it('doesn’t look at another circuit on its way onto the desk', async () => {
    const l = await open('light', 1);
    l.panel.still = true;
    l.put('led-red', 'c11 c12');
    expect(l.did).toEqual([]);
    l.panel.still = false;
    l.panel.look();
    expect(l.did).toEqual([[2, false]]);
  });

  it('starts again with the circuit it began with, which Undo takes back', async () => {
    const l = await open('light', 1);
    l.power(true);
    l.put('led-red', 'c11 c12');
    l.change((doc) => void (doc.name = 'Mine'));
    const had = structuredClone(l.store.doc);
    l.button('Start again').press();
    expect(l.store.doc).toEqual({ ...l.lesson.start, name: 'Mine' });
    expect(l.text).toContain('1 of 4');
    // The first step is to turn the power on, so it's off, and not done already.
    expect(l.did.at(-1)).toEqual([0, false]);
    expect(l.said).toHaveLength(1);
    l.store.undo();
    expect(l.store.doc).toEqual(had);
  });

  it('folds to its name, and opens again for a hint', async () => {
    const l = await open('light', 1);
    l.panel.key('u', false);
    expect(l.panel.folded).toBe(true);
    l.panel.key('i', false);
    expect(l.panel.folded).toBe(false);
    expect(l.panel.key('x', false)).toBe(false);
    l.button('Close the lesson').press();
    expect(l.closed).toBe(1);
  });
});

describe('The light on what a hint is about', () => {
  it('takes the view to it only when it’s out of sight', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', new FakeStorage());
    useDesk();
    const { start } = (await loadLesson('light'))!;
    const near = desk(structuredClone(start));
    near.tools.showWhere([h('c11'), h('c12')], [], true);
    expect(near.seen.centred).toBeNull();
    const far = desk({ ...structuredClone(start), boards: [{ id: 'b1', type: 'bb400', x: 3000, z: 0 }] });
    far.tools.showWhere([h('c11'), h('c12')], []);
    expect(far.seen.centred).toBeNull();
    far.tools.showWhere([h('c11'), h('c12')], [], true);
    const at = far.sync.holeWorld(h('c11'))!;
    expect(far.seen.centred!.distanceTo(new THREE.Vector3(at.x, at.y, at.z))).toBeLessThan(3);
  });
});
