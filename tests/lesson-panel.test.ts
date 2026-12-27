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
import { keepProgress, readProgress } from '../src/lessons/progress';
import { LessonPanel } from '../src/ui/lesson-panel';
import { Lessons } from '../src/ui/lessons';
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
  offsetLeft = 56;
  offsetWidth = 280;
  style = { setProperty: () => {} };
  dataset: Record<string, string> = {};
  children: Node[] = [];
  private own = '';
  private click: ((e: object) => void) | null = null;
  readonly classList = {
    contains: (c: string) => this.className.split(' ').includes(c),
    remove: (c: string) => void this.classList.toggle(c, false),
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
        showWhere: (holes: HoleRef[], parts: string[]) => void (lit = [...holes.map((x) => x.hole), ...parts]),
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
  it('ticks a step off by itself, and goes on when it’s told to', async () => {
    const l = await open('light');
    expect(l.text).toContain('1 of 4');
    expect(l.text).toContain(l.lesson.steps[0].title);
    expect(l.button('Next').disabled).toBe(true);
    l.power(true);
    expect(l.did).toEqual([[1, false]]);
    // It stays there to be read.
    expect(l.text).toContain('1 of 4');
    l.button('Next').press();
    expect(l.text).toContain('2 of 4');
  });

  it('goes back to a step that’s done, and no further on than the first that isn’t', async () => {
    const l = await open('light', 2);
    expect(l.text).toContain('3 of 4');
    l.panel.key('j', true);
    l.panel.key('j', true);
    l.panel.key('j', true);
    expect(l.text).toContain('1 of 4');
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
    l.put('led-red', 'c20 c21');
    expect(l.lit).toEqual([]);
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
    expect(l.text).toContain('Next: Push button');
    l.button('Next: Push button').press();
    expect(l.opened).toEqual(['button']);
    expect((await open('nano', 4)).text).toContain('Lesson complete');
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
    const plain = ({ boards, parts, wires, name }: CircuitDoc): object => ({
      ...{ boards, name, parts: parts.map(({ def, pins }) => [def, pins]), wires },
    });
    expect(plain(l.store.doc)).toEqual(plain({ ...l.lesson.start, name: 'Mine' }));
    expect(l.text).toContain('1 of 4');
    // The first step is to turn the power on, so it's off, and not done already.
    expect(l.did.at(-1)).toEqual([0, false]);
    expect(l.said).toHaveLength(1);
    l.store.undo();
    expect(l.store.doc).toEqual(had);
  });

  it('gives a program back with Undo after starting again', async () => {
    const l = await open('nano', 2);
    l.store.update((doc) => void (doc.parts[0].source = 'all my own work'), { history: false, work: true });
    const had = structuredClone(l.store.doc);
    l.button('Start again').press();
    expect(l.store.doc.parts[0].source).toBe(l.lesson.start.parts[0].source);
    l.store.undo();
    expect(l.store.doc).toEqual(had);
  });

  it('counts no step as done on the way back to the start', async () => {
    // The circuit it starts from is bright enough for the second step.
    const l = await open('brightness');
    l.change((doc) => void (doc.parts.find((p) => p.def === 'resistor')!.value = 10_000));
    l.button('Next').press();
    expect(l.did).toEqual([[1, false]]);
    l.button('Start again').press();
    expect(l.did).toEqual([
      [1, false],
      [0, false],
    ]);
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

describe('The address', () => {
  it('has the lesson in it while there’s something to do in it, and not once it’s done', async () => {
    const l = await open('light');
    const page = { href: 'https://bredbord.test/app/' };
    const parts = { '#work': new Node(), '#desk': new Node() };
    Object.assign(document, { querySelector: (s: keyof typeof parts) => parts[s] });
    let back = (): void => {};
    vi.stubGlobal('window', { ...globalThis, addEventListener: (_: string, heard: () => void) => (back = heard) });
    vi.stubGlobal('location', page);
    vi.stubGlobal('history', { state: null, replaceState: (_: unknown, __: string, to: URL) => (page.href = `${to}`) });
    const { doc } = l.store;
    doc.parts.push(
      { id: 'r', def: 'resistor', pins: [h('T+10'), h('a11')], value: 470 },
      { id: 'l', def: 'led-red', pins: [h('c11'), h('c12')] },
    );
    doc.wires.push({ id: 'w', a: h('a12'), b: h('T-11'), color: 'black' });
    const sim = { isOn: true, time: 0, result: { live: true, problems: [], leds: new Map() } };
    const lessons = new Lessons({
      ...{ store: l.store, sync: { connectivity: new Connectivity(doc) }, sim, library: {}, phone: false },
      ...{ tools: { showWhere: () => {} }, toast: () => {}, open: () => {}, fit: () => {} },
    } as unknown as ConstructorParameters<typeof Lessons>[0]);
    keepProgress('light', { done: 3, circuit: 'mine' });
    await lessons.show('light');
    expect(page.href).toBe('https://bredbord.test/app/?lesson=light');
    expect(lessons.left).toBeGreaterThan(300);
    sim.result.leds.set('l', { brightness: 1, current: 0.007 });
    lessons.look();
    expect(readProgress().light).toEqual({ done: 4, finished: true, circuit: 'mine' });
    // Loading the page again would begin a lesson that's in the address and done.
    expect(page.href).toBe('https://bredbord.test/app/');
    // On a phone, Back shuts a card and brings the address from before it was opened.
    page.href = 'https://bredbord.test/app/?lesson=light';
    back();
    expect(page.href).toBe('https://bredbord.test/app/');
    await lessons.show(null);
    await lessons.show('light');
    expect(page.href).toBe('https://bredbord.test/app/');
  });
});

describe('The light on what a hint is about', () => {
  it('is round every part it names, and leaves the one under the pointer its own', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', new FakeStorage());
    useDesk();
    const d = desk(structuredClone((await loadLesson('button'))!.start));
    const { highlights } = d.tools as unknown as {
      highlights: Record<'setShown' | 'setBoxes', (...a: unknown[]) => void>;
    };
    const [shown, boxes] = [vi.spyOn(highlights, 'setShown'), vi.spyOn(highlights, 'setBoxes')];
    const ids = d.store.doc.parts.slice(1).map((p) => p.id);
    d.tools.showWhere([], ids);
    expect(shown.mock.lastCall![0]).toEqual(ids);
    expect(boxes.mock.lastCall![1]).toBe('');
    // Going over the list of what's on the desk doesn't put it out.
    d.tools.point([{ kind: 'part', id: ids[0] }]);
    d.tools.point([]);
    expect(shown.mock.lastCall![0]).toEqual(ids);
    d.tools.showWhere([], []);
    expect(shown.mock.lastCall![0]).toEqual([]);
  });

  it('takes the view to it only when it’s out of sight', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', new FakeStorage());
    useDesk();
    const { start } = (await loadLesson('light'))!;
    const near = desk(structuredClone(start));
    near.tools.showWhere([h('c11'), h('c12')], [], true);
    expect(near.seen.centred).toBeNull();
    expect(near.seen.fitted).toBeNull();
    // With holes too small to tap, as on a phone, it goes in.
    near.seen.mmPerPixel = 0.3;
    near.tools.showWhere([h('c11'), h('c12')], [], true);
    expect(near.seen.fitted!.getSize(new THREE.Vector3()).x).toBeLessThan(40);
    const far = desk({ ...structuredClone(start), boards: [{ id: 'b1', type: 'bb400', x: 3000, z: 0 }] });
    far.tools.showWhere([h('c11'), h('c12')], []);
    expect(far.seen.centred).toBeNull();
    far.tools.showWhere([h('c11'), h('c12')], [], true);
    const at = far.sync.holeWorld(h('c11'))!;
    expect(far.seen.centred!.distanceTo(new THREE.Vector3(at.x, at.y, at.z))).toBeLessThan(3);
  });
});
