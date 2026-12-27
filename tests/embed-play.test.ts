// The phone app's desk (src/embed.ts) with a circuit that's only played: the real one, with nothing drawn, told things
// as the app tells it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Simulation } from '../src/app/simulation';
import type { Store } from '../src/app/store';
import type { ItemRef } from '../src/app/scene-sync';
import type { Tools } from '../src/app/tools/tools';
import type { FromDesk, ToDesk } from '../src/embed';
import type { DeskOption } from '../src/embed-options';
import type { CircuitDoc } from '../src/engine/circuit';
import { Bench, h } from './helpers/bench';
import { stillView } from './helpers/desk';
import { pen } from './helpers/page';

vi.mock('../src/view/view', () => ({
  View: class {
    constructor() {
      return Object.assign(stillView().view, { renderer: pen });
    }
  },
}));

const pins = (n: number, row = 'a'): string[] => Array.from({ length: n }, (_, i) => `${row}${i + 1}`);

/** One of everything with settings on its card, powered, with a note. */
function circuit(): CircuitDoc {
  const { doc } = new Bench()
    .part('r1', 'resistor', ['a10', 'a14'], { value: 470 })
    .part('d1', 'led-red', ['c14', 'c15'])
    .part('s1', 'button', ['f20', 'e20', 'f22', 'e22'])
    .part('s2', 'slide-switch', ['a26', 'a27', 'a28'])
    .part('p1', 'pot', ['b40', 'b41', 'b42'], { value: 10_000 })
    .part('m1', 'sensor-dht22', ['h50', 'h51', 'h52'])
    .part('u1', 'AT28C256', [...pins(14, 'e'), ...pins(14, 'f').reverse()], { data: btoa('\u0001\u0002') })
    .part(
      'u2',
      'usb-serial',
      pins(6, 'j').map((_, i) => `j${i + 55}`),
    )
    .wire('b10', 'T+10');
  doc.supplies = [{ id: 'v1', x: 0, z: 160, volts: 5, limit: 1 }];
  doc.meters = [{ id: 'k1', x: 200, z: 160, mode: 'off' }];
  doc.scopes = [{ id: 'o1', x: 0, z: 400, timebase: 0.1, voltsPerDiv: 2 }];
  doc.generators = [{ id: 'g1', x: 200, z: 400, wave: 'sine', hz: 100, volts: 5, offset: 0 }];
  doc.probes = [{ id: 'q1', at: h('c10') }];
  doc.notes = [{ id: 'n1', at: h('a14'), text: 'Glows' }];
  doc.nextId = 100;
  return doc;
}

const EVERYTHING: readonly { kind: ItemRef['kind']; id: string }[] = [
  ...['r1', 'd1', 's1', 's2', 'p1', 'm1', 'u1', 'u2', 'pwr'].map((id) => ({ kind: 'part' as const, id })),
  { kind: 'wire', id: 'w0' },
  { kind: 'board', id: 'b1' },
  { kind: 'supply', id: 'v1' },
  { kind: 'meter', id: 'k1' },
  { kind: 'scope', id: 'o1' },
  { kind: 'generator', id: 'g1' },
];

/** What a circuit is built of, without how a hand has left its switches, knobs and instruments. */
function built(doc: CircuitDoc): string {
  const stands = (list: readonly { id: string; x: number; z: number }[] = []) => list.map(({ id, x, z }) => [id, x, z]);
  const { parts, supplies, meters, scopes, generators, ...rest } = doc;
  return JSON.stringify([
    rest,
    parts.map((p) => ({ ...p, state: undefined, around: undefined })),
    ...[supplies, meters, scopes, generators].map(stands),
  ]);
}

/** All an app can say to a desk but what puts another circuit on it, and enough of each to change something. */
const SAID: Readonly<Record<Exclude<ToDesk['type'], 'load' | 'example' | 'option' | 'power'>, readonly object[]>> = {
  visit: [{}],
  toNote: [{ index: 0 }, { index: 5 }],
  finish: [{}],
  copied: [{ text: JSON.stringify({ parts: [], wires: [] }) }, { text: null }],
  add: [{ doc: circuit(), name: 'Mine' }],
  place: [{ part: 'led-red' }],
  board: [{ board: 'mini' }],
  carry: [{ what: 'supply' }],
  probe: [{}],
  note: [{}],
  notes: [{ on: true }, { on: false }],
  wire: [{}],
  color: [{ color: 'blue' }],
  rotate: [{}],
  duplicate: [{}],
  delete: [{}],
  deselect: [{}],
  cancel: [{}],
  undo: [{}],
  redo: [{}],
  fit: [{}],
  cut: [{}],
  paste: [{}],
  list: [{ query: '' }],
  pick: [{ index: 0 }],
  pause: [{}],
  step: [{}],
  select: [{ on: true }],
  problem: [{ index: 0 }],
  speed: [{ scale: 0.1 }],
  traces: [{ on: true, span: 1 }],
  listen: [{ id: null }],
  memoryFrom: [{ from: 64 }],
  fill: [{ preset: null }, { preset: 0 }],
  codeOpen: [{ on: true }],
  code: [
    { request: { do: 'open', part: 'u1' } },
    { request: { do: 'source', circuit: 1, part: 'u1', seq: 1, source: 'NOP' } },
    { request: { do: 'write' } },
    { request: { do: 'pick', id: '0' } },
    { request: { do: 'baud', baud: 300 } },
    { request: { do: 'file', name: 'x.bin', data: 'AAAA' } },
    { request: { do: 'clear' } },
  ],
  knob: [{ value: 900 }],
  key: [{ key: 'ArrowUp', down: true }],
  game: [{ on: false }],
  page: [{ on: false }],
  covered: [{ height: 200, show: true }],
  top: [{ on: false }],
  look: [{ on: true }, { on: false }],
  picture: [{ view: 'top' }],
  pin: [{ index: 0 }, { index: null }],
  hush: [{ on: true }, { on: false }],
  settings: [{ graphics: 'low', magnifier: false, pinNames: true, snapping: false, wires: 'classic', muted: false }],
};

const OPTIONS: readonly [DeskOption['id'], string][] = [
  ...(['blue', 'red'] as const).map((v): [string, string] => ['color', v]),
  ...['3', '1000'].flatMap((v): [string, string][] => [
    ['size', v],
    ['value', v],
    ['typed', v],
    ['image', v],
    ['holes', v],
  ]),
  ['def', 'resistor-half'],
  ['def', 'led-blue'],
  ['railsize', 'bb400'],
  ['held', '1'],
  ['switch', '1'],
  ['jumper0', '0'],
  ['volts', '9'],
  ['mode', 'dcv'],
  ['timebase', '1'],
  ['hz', '1000'],
];

/** The app's desk, freshly started, and all it has said. */
async function phoneDesk() {
  const heard: FromDesk[] = [];
  Object.assign(globalThis, {
    ReactNativeWebView: {
      postMessage: (data: string) => void heard.push(JSON.parse(data.slice(data.indexOf('{'))) as FromDesk),
    },
  });
  vi.resetModules();
  await import('../src/embed');
  const last = <T extends FromDesk['type']>(type: T) =>
    heard.findLast((m): m is Extract<FromDesk, { type: T }> => m.type === type);
  await vi.waitFor(() => expect(last('ready')).toBeDefined());
  const { bredbord, bb } = globalThis as unknown as {
    bredbord: { send(m: ToDesk): void };
    bb: { store: Store; sim: Simulation; tools: Tools };
  };
  return {
    ...bb,
    heard,
    last,
    send: (type: ToDesk['type'], more: object = {}) => bredbord.send({ type, ...more } as ToDesk),
  };
}

/** That desk with the circuit on it to be played, once it has started. */
async function played(doc = circuit()) {
  const desk = await phoneDesk();
  desk.send('visit');
  desk.send('load', { doc, key: 1 });
  await vi.advanceTimersByTimeAsync(50);
  return desk;
}

beforeEach(() => {
  vi.useFakeTimers();
  const nothing = () => {};
  vi.stubGlobal('window', globalThis);
  const canvas = () => ({
    ...{ width: 1, height: 1, style: {}, getContext: () => pen, addEventListener: nothing, setPointerCapture: nothing },
    classList: { add: nothing, remove: nothing, toggle: nothing },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }),
  });
  const element = (tag: string) => (tag === 'canvas' ? canvas() : pen);
  const stand: Record<string, unknown> = {
    document: {
      ...{ documentElement: pen, body: pen, hidden: false, fonts: { load: async () => [], ready: Promise.resolve() } },
      ...{ createElement: element, createElementNS: () => pen, querySelector: canvas, addEventListener: nothing },
    },
    getComputedStyle: () => ({ getPropertyValue: () => 'sans-serif' }),
    matchMedia: () => ({ matches: false, addEventListener: nothing }),
    addEventListener: nothing,
    removeEventListener: nothing,
    requestAnimationFrame: (fn: (t: number) => void) => setTimeout(() => fn(performance.now()), 16),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    ResizeObserver: class {
      observe = nothing;
      unobserve = nothing;
    },
    ImageData: class {
      data = new Uint8ClampedArray(4);
    },
  };
  for (const [name, is] of Object.entries(stand)) vi.stubGlobal(name, is);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the app’s desk told that a circuit is only played', () => {
  it('takes no edit from anything the app can say', async () => {
    const { store, sim, tools, send, heard } = await played();
    const was = built(store.doc);
    for (const thing of EVERYTHING) {
      const pick = () => tools.select(thing);
      if (sim.isOn) send('power');
      for (const [type, all] of Object.entries(SAID))
        for (const more of all) {
          pick();
          send(type as ToDesk['type'], more);
          expect(built(store.doc), `${thing.id}: ${type} ${JSON.stringify(more)}`).toBe(was);
          expect(tools.mode, type).toBe('select');
        }
      for (const [id, value] of OPTIONS) {
        pick();
        send('option', { id, value });
        expect(built(store.doc), `${thing.id}: ${id} ${value}`).toBe(was);
      }
      // What's typed is kept a moment later, where it's kept.
      vi.advanceTimersByTime(700);
      expect(built(store.doc), thing.id).toBe(was);
    }
    expect(tools.canUndo).toBe(false);
    // Nor is there anything sent to be kept, or a picture of it, or something to paste elsewhere.
    expect(heard.filter((m) => ['doc', 'picture', 'copied'].includes(m.type))).toEqual([]);
  }, 60_000);

  it('still takes what a hand does at the bench', async () => {
    const { store, sim, tools, send, last } = await played();
    const part = (id: string) => store.doc.parts.find((p) => p.id === id)!;
    const set = (id: string, option: string, value: string, kind: ItemRef['kind'] = 'part') => {
      tools.select({ kind, id });
      send('option', { id: option, value });
    };
    // On by itself, and off and on by its button.
    expect(sim.isOn).toBe(true);
    send('power');
    expect(sim.isOn).toBe(false);
    send('power');
    expect(sim.isOn).toBe(true);
    set('s1', 'held', '1');
    expect(sim.isHeld('s1')).toBe(true);
    set('s2', 'switch', '1');
    expect(part('s2').state).toBe(1);
    set('m1', 'around:temperature', '30');
    expect(part('m1').around).toMatchObject({ temperature: 30 });
    set('v1', 'volts', '9', 'supply');
    expect(store.doc.supplies![0].volts).toBe(9);
    set('k1', 'mode', 'dcv', 'meter');
    expect(store.doc.meters![0].mode).toBe('dcv');
    set('o1', 'timebase', '1', 'scope');
    expect(store.doc.scopes![0].timebase).toBe(1);
    set('g1', 'hz', '1000', 'generator');
    expect(store.doc.generators![0].hz).toBe(1000);
    tools.select({ kind: 'part', id: 'p1' });
    send('knob', { value: 900 });
    expect(part('p1').state).toBe(900);
    send('pause');
    expect(sim.isPaused).toBe(true);
    send('speed', { scale: 0.1 });
    expect(sim.timeScale).toBe(0.1);
    expect(last('state')).toMatchObject({ on: true, canUndo: false, paused: true, knob: 900 });
  }, 60_000);

  it('says which notes there are and whether there’s code, and goes to a note', async () => {
    const { send, heard, last } = await played();
    const types = heard.map((m) => m.type);
    expect(types.indexOf('visit')).toBeLessThan(types.indexOf('loaded'));
    expect(last('visit')).toEqual({ type: 'visit', notes: ['Glows'], code: true });
    expect(heard.filter((m) => m.type === 'toast')).toEqual([]);
    expect(last('state')).toMatchObject({ notes: 1, notesShown: false });
    send('toNote', { index: 0 });
    expect(last('state')).toMatchObject({ notesShown: true });
  }, 60_000);

  it('starts one of the examples too, and one it can’t show all of, and says so', async () => {
    const { store, sim, send, last } = await phoneDesk();
    send('visit');
    send('example', { index: 0 });
    await vi.waitFor(() => expect(sim.isOn).toBe(true));
    expect(last('visit')).toBeTruthy();
    send('delete');
    expect(store.canUndo).toBe(false);
    const doc = circuit();
    doc.parts.push({ id: 'x', def: 'not-made-yet', pins: [h('a60')] });
    send('load', { doc, key: 2 });
    await vi.advanceTimersByTimeAsync(50);
    expect(last('loaded')).toMatchObject({ key: 2, whole: false });
    expect(last('toast')!.text).toBe('Some of this circuit can’t be shown here');
    expect(sim.isOn).toBe(true);
  }, 60_000);

  it('has cards that say what a part is, and ask only what a hand does', async () => {
    const { tools, last } = await played();
    const card = (id: string) => {
      tools.select({ kind: 'part', id });
      return last('state')!;
    };
    expect(card('r1').options).toEqual([
      { id: 'value', label: 'Resistance', look: 'said', choices: [{ value: '470', label: '470 Ω' }], current: '470' },
      expect.objectContaining({ id: 'def', look: 'said' }),
    ]);
    expect(card('r1').selection).toMatchObject({ ref: 'R1', rotate: false });
    expect(card('s1').options).toEqual([expect.objectContaining({ id: 'held' })]);
    expect(card('s1').options[0].look).toBeUndefined();
    expect(card('u1').memory).toMatchObject({ size: 32768, rom: false, presets: [] });
  }, 60_000);
});

describe('the app’s desk that isn’t told so', () => {
  it('is edited as ever, and sends the circuit to be kept', async () => {
    const { store, sim, tools, send, last } = await phoneDesk();
    send('load', { doc: circuit(), key: 1 });
    await vi.advanceTimersByTimeAsync(50);
    expect(sim.isOn).toBe(false);
    expect(last('visit')).toBeUndefined();
    tools.select({ kind: 'part', id: 'r1' });
    expect(last('state')!.options[0].look).toBeUndefined();
    send('option', { id: 'value', value: '1000' });
    send('delete');
    expect(store.doc.parts.some((p) => p.id === 'r1')).toBe(false);
    vi.advanceTimersByTime(500);
    expect(last('doc')!.doc.parts).toHaveLength(store.doc.parts.length);
  }, 60_000);
});
