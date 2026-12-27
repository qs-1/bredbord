import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Store } from '../src/app/store';
import { describePin, describeVolts, polarityTags } from '../src/app/tools/describe';
import { clearDeskSpot, DESK_GAP, footprint, railSpan, supplySpotBeside } from '../src/app/tools/desk';
import {
  addDeskItem,
  addSupplyWithLeads,
  boardWouldMove,
  deleteItem,
  moveBoard,
  railHolesResize,
  scopeKeyChange,
  generatorDragged,
  generatorNotched,
  generatorSets,
  generatorWave,
  setGeneratorSettings,
  setScopeSettings,
  setSupplySettings,
} from '../src/app/tools/edits';
import { Tools } from '../src/app/tools/tools';
import { boardSpec } from '../src/engine/breadboard';
import { createDoc, type CircuitDoc, type HoleRef, type ScopeDoc } from '../src/engine/circuit';
import { GENERATOR_SIZE } from '../src/engine/generator';
import { METER_SIZE } from '../src/engine/meter';
import { PARTS, type DipDef } from '../src/engine/parts';
import { channelChange, SCOPE_SIZE, softKeys, type ScopeKey } from '../src/engine/scope';
import { SUPPLY_SIZE } from '../src/engine/supply';
import { detachRails } from '../src/engine/rails';

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });

/** A board with a resistor and a wire on it, a probe, and a meter beside it. */
function bench(): CircuitDoc {
  const doc = createDoc();
  doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 1000 });
  doc.wires.push({ id: 'w1', a: h('c5'), b: h('h5'), color: 'red', points: [{ x: 1, z: 2 }] });
  doc.probes = [{ id: 'p1', at: h('a10') }];
  doc.meters = [{ id: 'm1', x: 0, z: 120, mode: 'dcv' }];
  doc.wires.push({ id: 'w2', a: { board: 'm1', hole: 'V' }, b: h('j20'), color: 'red' });
  return doc;
}

describe('document edits', () => {
  it('adds instruments with their defaults, and boards without selecting them', () => {
    const doc = createDoc();
    expect(addDeskItem(doc, 'board', { x: 200, z: 0 }, 'bb400')).toBeNull();
    expect(doc.boards.at(-1)).toMatchObject({ type: 'bb400', x: 200, z: 0 });
    const meter = addDeskItem(doc, 'meter', { x: 0, z: 100 });
    expect(meter?.kind).toBe('meter');
    expect(doc.meters?.[0]).toMatchObject({ id: meter?.id, mode: 'dcv' });
    const scope = addDeskItem(doc, 'scope', { x: 0, z: -100 });
    expect(doc.scopes?.[0]).toEqual({ id: scope?.id, x: 0, z: -100, timebase: 0.1, voltsPerDiv: 2 });
    const four = addDeskItem(doc, 'scope4', { x: 200, z: -100 });
    expect(four).toEqual({ kind: 'scope', id: doc.scopes?.[1].id });
    expect(doc.scopes?.[1]).toEqual({ id: four?.id, x: 200, z: -100, channels: 4, timebase: 0.1, voltsPerDiv: 2 });
  });

  it('puts a bench supply down with red on + and black on −', () => {
    const doc = createDoc();
    const id = addSupplyWithLeads(doc, { x: -150, z: 0 }, h('a1'), h('a5'));
    expect(doc.supplies).toEqual([{ id, x: -150, z: 0, volts: 5, limit: 1 }]);
    expect(doc.wires.map((w) => [w.a.hole, w.b.hole, w.color])).toEqual([
      ['+', 'a1', 'red'],
      ['-', 'a5', 'black'],
    ]);
  });

  it('deletes a board with everything plugged into it, but not what is beside it', () => {
    const doc = bench();
    deleteItem(doc, { kind: 'board', id: 'b1' });
    expect(doc.boards).toEqual([]);
    expect(doc.parts).toEqual([]);
    expect(doc.wires).toEqual([]);
    expect(doc.probes).toEqual([]);
    expect(doc.meters).toHaveLength(1);
  });

  it('deletes an instrument with its leads', () => {
    const doc = bench();
    deleteItem(doc, { kind: 'meter', id: 'm1' });
    expect(doc.meters).toEqual([]);
    expect(doc.wires.map((w) => w.id)).toEqual(['w1']);
    expect(doc.parts).toHaveLength(1);
  });

  it('moves a board with its parts in their holes and its wires’ bends', () => {
    const doc = bench();
    expect(boardWouldMove(doc, 'b1', { x: 0, z: 0 })).toBe(false);
    expect(boardWouldMove(doc, 'b1', { x: 30, z: 0 })).toBe(true);
    expect(moveBoard(doc, 'b1', { x: 30, z: -10 })).toBe('b1');
    expect(doc.boards[0]).toMatchObject({ x: 30, z: -10 });
    expect(doc.parts[0].pins).toEqual([h('a10'), h('a14')]);
    // Both ends on the board: its bend comes along. One end on the meter: the meter stays put.
    expect(doc.wires[0].points).toEqual([{ x: 31, z: -8 }]);
    expect(doc.meters?.[0]).toMatchObject({ x: 0, z: 120 });
  });

  it('moves a board’s clipped rails with it', () => {
    const doc = createDoc();
    const rails = detachRails(doc, 'b1');
    if (!('top' in rails)) throw new Error(rails.reason);
    const before = doc.boards.map((b) => ({ ...b }));
    moveBoard(doc, 'b1', { x: 50, z: 0 });
    for (const b of doc.boards) expect(b.x).toBeCloseTo(before.find((o) => o.id === b.id)!.x + 50);
  });

  it('won’t shorten a rail onto holes in use', () => {
    const doc = createDoc();
    doc.boards = [{ id: 'r', type: 'rail', x: 0, z: 0 }];
    const last = boardSpec('rail').holes.at(-1)!.name;
    doc.wires.push({ id: 'w', a: h(last, 'r'), b: h(boardSpec('rail').holes[0].name, 'r'), color: 'red' });
    expect(railHolesResize(doc, 'r', 10)).toEqual({ error: 'Those holes are in use' });
    expect(railHolesResize(doc, 'r', 50)).toBeNull();
    const longer = railHolesResize(doc, 'r', 60);
    expect(longer && 'type' in longer && longer.type).toBe('rail-60');
  });

  it('keeps a bench supply to what it can do', () => {
    const s = { id: 's', x: 0, z: 0, volts: 5, limit: 1 };
    setSupplySettings(s, { volts: 45, limit: 0.01 });
    expect(s).toMatchObject({ volts: 30, limit: 0.1 });
    setSupplySettings(s, { volts: 3.14159 });
    expect(s.volts).toBe(3.14);
  });

  it('has a signal generator play a sound at what a guitar gives, unless somebody has set it', () => {
    const doc = bench();
    addDeskItem(doc, 'generator', { x: 0, z: 100 });
    const g = doc.generators![0];
    setGeneratorSettings(g, generatorWave(g, 'guitar'));
    expect(g).toMatchObject({ wave: 'guitar', volts: 0.2, offset: 0, hz: 1000 });
    // Its first knob is then how fast it's played, and turned there and back it's nothing to save.
    expect([generatorSets(g, 'hz'), generatorSets(g, 'volts')]).toEqual(['speed', 'volts']);
    setGeneratorSettings(g, { speed: generatorDragged('speed', 1, -120) });
    expect(g.speed).toBe(0.5);
    setGeneratorSettings(g, { speed: generatorNotched('speed', 0.95, 1, false) });
    expect(g).not.toHaveProperty('speed');
    // And back, to what a chip can take.
    setGeneratorSettings(g, generatorWave(g, 'square'));
    expect(g).toMatchObject({ wave: 'square', volts: 5, offset: 2.5 });
    expect(generatorSets(g, 'hz')).toBe('hz');
    setGeneratorSettings(g, { volts: 1 });
    setGeneratorSettings(g, generatorWave(g, 'drums'));
    expect(g).toMatchObject({ wave: 'drums', volts: 1, offset: 2.5 });
  });

  it('keeps a signal generator to what it can do, however its knobs are turned', () => {
    const doc = bench();
    const put = addDeskItem(doc, 'generator', { x: 0, z: 100 })!;
    const g = doc.generators![0];
    expect(g).toEqual({ id: put.id, x: 0, z: 100, wave: 'square', hz: 1000, volts: 5, offset: 2.5 });
    setGeneratorSettings(g, { hz: 5e7, volts: 18, off: true });
    expect(g).toMatchObject({ hz: 1e6, volts: 18, offset: 1, off: true });
    setGeneratorSettings(g, { off: false });
    expect(g).not.toHaveProperty('off');
    expect(generatorDragged('hz', 1000, 120)).toBe(10_000);
    expect(generatorDragged('offset', 1, -20)).toBe(0);
    // Up and down again comes back to where it was, across a new digit too.
    for (const was of [1000, 990, 47, 0.5]) {
      const up = generatorNotched('hz', was, 1, false);
      expect(up).toBeGreaterThan(was);
      expect(generatorNotched('hz', up, -1, false)).toBeCloseTo(was, 9);
    }
    expect(generatorNotched('hz', 1000, 1, true)).toBe(2000);
    expect(generatorNotched('volts', 5, -1, false)).toBeCloseTo(4.9, 9);
    doc.wires.push({ id: 'gw', a: { board: g.id, hole: 'OUT' }, b: h('a20'), color: 'red' });
    deleteItem(doc, put);
    expect(doc.generators).toEqual([]);
    expect(doc.wires.some((w) => w.id === 'gw')).toBe(false);
  });

  it('doesn’t save a scope’s defaults', () => {
    const s: ScopeDoc = { id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2, offset1: 1, ac1: true };
    setScopeSettings(s, { offset1: 0, ac1: false, trigger: { level: 1.5 } });
    expect(s).not.toHaveProperty('offset1');
    expect(s).not.toHaveProperty('ac1');
    expect(s.trigger).toMatchObject({ level: 1.5, source: 'CH1' });
    setScopeSettings(s, { trigger: { level: undefined } });
    expect(s.trigger).not.toHaveProperty('level');
  });

  it('puts a scope’s setting back when its key is pressed twice', () => {
    const s: ScopeDoc = { id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2 };
    const press = (key: ScopeKey): void => setScopeSettings(s, scopeKeyChange(s, key));
    for (const key of ['channel1', 'channel2', 'coupling1', 'coupling2', 'source', 'slope', 'mode'] as const)
      press(key);
    expect(s).toMatchObject({ off1: true, off2: true, ac1: true, ac2: true });
    expect(s.trigger).toEqual({ source: 'CH2', edge: 'fall', mode: 'normal' });
    for (const key of ['channel1', 'channel2', 'coupling1', 'coupling2', 'source', 'slope', 'mode'] as const)
      press(key);
    expect(s).toEqual({
      id: 'o',
      x: 0,
      z: 0,
      timebase: 0.1,
      voltsPerDiv: 2,
      trigger: { source: 'CH1', edge: 'rise', mode: 'auto' },
    });
  });

  it('keeps nothing of a scope’s that’s back as it came', () => {
    const plain = { id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2 };
    const s: ScopeDoc = { ...plain };
    setScopeSettings(s, channelChange('CH1', { flipped: true, ac: true, on: false, offset: 1, voltsPerDiv: 20 }));
    setScopeSettings(s, { fft: { log: true, volts: true } });
    expect(s).toEqual({
      ...{ ...plain, voltsPerDiv: 10, wide1: true, flip1: true, ac1: true, off1: true, offset1: 1 },
      fft: { source: 'CH1', top: 200, log: true, volts: true },
    });
    setScopeSettings(s, channelChange('CH1', { flipped: false, ac: false, on: true, offset: 0, voltsPerDiv: 2 }));
    setScopeSettings(s, { fft: { log: false, volts: false, top: 5000 } });
    expect(s).toEqual({ ...plain, fft: { source: 'CH1', top: 5000 } });
    setScopeSettings(s, { fft: undefined });
    expect(s).toEqual(plain);
  });

  it('turns the trigger’s level over with its channel, so it stays on the same spot of the wave', () => {
    const plain = { id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2 };
    const trigger = { source: 'CH2', edge: 'rise', mode: 'normal' } as const;
    const s: ScopeDoc = { ...plain, trigger: { ...trigger, level: 3 } };
    setScopeSettings(s, channelChange('CH2', { flipped: true }));
    expect(s).toEqual({ ...plain, flip2: true, trigger: { ...trigger, level: -3 } });
    // Said again it changes nothing, and nor does another channel.
    setScopeSettings(s, channelChange('CH2', { flipped: true }));
    setScopeSettings(s, channelChange('CH1', { flipped: true }));
    expect(s.trigger!.level).toBe(-3);
    setScopeSettings(s, channelChange('CH2', { flipped: false }));
    expect(s.trigger!.level).toBe(3);
    // The middle of the signal is that either way up.
    setScopeSettings(s, { trigger: { level: undefined } });
    setScopeSettings(s, channelChange('CH2', { flipped: true }));
    expect(s.trigger).toEqual(trigger);
  });

  it('has every key under a scope’s screen change what the menu says over it', () => {
    const sets: Omit<ScopeDoc, 'id' | 'x' | 'z'>[] = [
      { timebase: 0.1, voltsPerDiv: 2 },
      { timebase: 0.1, voltsPerDiv: 2, fft: { source: 'CH2', top: 1000 } },
      { timebase: 0.1, voltsPerDiv: 2, channels: 4 },
      {
        timebase: 0.1,
        voltsPerDiv: 2,
        channels: 4,
        chosen: 'CH3',
        trigger: { source: 'CH4', edge: 'fall', mode: 'auto' },
      },
      { timebase: 0.1, voltsPerDiv: 2, channels: 4, fft: { source: 'CH4', top: 1000, log: true } },
    ];
    for (const set of sets)
      for (const k of [0, 1, 2, 3, 4]) {
        const s: ScopeDoc = { id: 'o', x: 0, z: 0, ...structuredClone(set) };
        expect(softKeys(s)).toHaveLength(5);
        const { key, name, value } = softKeys(s)[k];
        setScopeSettings(s, scopeKeyChange(s, key, 1.23456));
        expect(softKeys(s)[k], `${name} on ${JSON.stringify(set)}`).not.toEqual({ key, name, value });
      }
  });

  it('takes the trigger round all four channels, and holds its level where it is', () => {
    const s: ScopeDoc = { id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2, channels: 4 };
    const seen = [1, 2, 3, 4].map(() => {
      setScopeSettings(s, scopeKeyChange(s, 'source'));
      return s.trigger!.source;
    });
    expect(seen).toEqual(['CH2', 'CH3', 'CH4', 'CH1']);
    setScopeSettings(s, scopeKeyChange(s, 'hold', 1.23456));
    expect(s.trigger!.level).toBe(1.235);
    setScopeSettings(s, scopeKeyChange(s, 'hold', 1.23456));
    expect(s.trigger).not.toHaveProperty('level');
    setScopeSettings(s, scopeKeyChange(s, 'modeNormal'));
    setScopeSettings(s, scopeKeyChange(s, 'modeNormal'));
    expect(s.trigger!.mode).toBe('normal');
    setScopeSettings(s, scopeKeyChange(s, 'modeAuto'));
    expect(s.trigger!.mode).toBe('auto');
  });

  it('picks one of four channels with its key, turns it off once it’s picked, and on again', () => {
    const plain = { id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2, channels: 4 as const };
    const s: ScopeDoc = { ...plain };
    const press = (key: ScopeKey): ScopeDoc => {
      setScopeSettings(s, scopeKeyChange(s, key));
      return s;
    };
    expect(press('channel3')).toEqual({ ...plain, chosen: 'CH3' });
    expect(press('channel3')).toEqual({ ...plain, chosen: 'CH3', off3: true });
    // The knobs turn CH1 now, so its key turns it off.
    expect(press('channel1')).toEqual({ ...plain, chosen: 'CH3', off3: true, off1: true });
    expect(press('channel3')).toEqual({ ...plain, chosen: 'CH3', off1: true });
    expect(press('channel1')).toEqual(plain);
  });
});

describe('desk layout', () => {
  it('pushes a board dropped onto another out to touch it', () => {
    const doc = createDoc();
    const at = clearDeskSpot(doc, 'board', 10, 5, { type: 'bb830', snapping: true });
    const size = footprint('board', 'bb830');
    expect(at.valid).toBe(true);
    const clear = Math.abs(at.x) >= size.x - 0.01 || Math.abs(at.z) >= size.z - 0.01;
    expect(clear).toBe(true);
  });

  it('keeps instruments a gap away from boards', () => {
    const doc = createDoc();
    const at = clearDeskSpot(doc, 'meter', 0, 0, { snapping: false });
    const board = footprint('board');
    const meter = footprint('meter');
    const gapZ = Math.abs(at.z) - (board.z + meter.z) / 2;
    const gapX = Math.abs(at.x) - (board.x + meter.x) / 2;
    expect(Math.max(gapX, gapZ)).toBeGreaterThanOrEqual(DESK_GAP - 0.1);
  });

  it('puts a supply going in by its leads beside the nearest side of the board', () => {
    const doc = createDoc();
    const spec = boardSpec('bb830');
    const left = spec.hole('a2')!;
    const spot = supplySpotBeside(doc, 'b1', { x: left.x, z: left.z }, false)!;
    expect(spot.valid).toBe(true);
    expect(spot.x).toBeLessThan(-spec.length / 2);
  });

  it('keeps instruments off a power module hanging off the end of a board', () => {
    const doc = createDoc();
    const spec = boardSpec('bb830');
    const pins = ['T+1', 'T-1', 'B+1', 'B-1'].map((hole) => ({ board: 'b1', hole }));
    doc.parts.push({ id: 'p1', def: 'power', pins });
    const left = Math.min(...pins.map((p) => spec.hole(p.hole)!.x));
    // The module reaches past the board's left end, so a meter just clear of the board alone overlaps it.
    const meter = footprint('meter');
    const want = { x: -spec.length / 2 - DESK_GAP - meter.x / 2, z: 0 };
    expect(left - 24).toBeLessThan(-spec.length / 2);
    const at = clearDeskSpot(doc, 'meter', want.x, want.z, { snapping: false });
    expect(at.valid).toBe(true);
    const clearOfModule = at.x + meter.x / 2 <= left - 24 - DESK_GAP + 0.1 || Math.abs(at.z) >= meter.z / 2 + 26;
    expect(clearOfModule).toBe(true);
    // Dragged with its board, the module counts as part of the board's outline.
    const span = railSpan(doc, 'b1')!;
    expect(span.x).toBeGreaterThan(spec.length);
  });

  it('knows the outline of a board with its rails apart', () => {
    const doc = createDoc();
    expect(railSpan(doc, 'b1')).toBeUndefined();
    detachRails(doc, 'b1');
    const span = railSpan(doc, 'b1')!;
    expect(span.x).toBeCloseTo(boardSpec('bb830').length);
    expect(span.z).toBeCloseTo(boardSpec('bb830').width, 0);
  });
});

describe('status bar words', () => {
  it('reads voltages as TTL levels', () => {
    expect(describeVolts(4.8)).toBe('4.80 V high');
    expect(describeVolts(0.2)).toBe('0.20 V low');
    expect(describeVolts(1.4)).toBe('1.40 V invalid');
    expect(describeVolts(NaN)).toBe('Floating');
  });

  it('names a part’s legs', () => {
    expect(describePin({ id: 'l', def: 'led-red', pins: [] }, 0)).toBe('Red LED anode (+)');
    expect(describePin({ id: 'c', def: '74LS00', pins: [] }, 13)).toBe(
      `74LS00 pin 14 (${(PARTS['74LS00'] as DipDef).pinNames[13]})`,
    );
    expect(describePin({ id: 'p', def: 'power', pins: [], state: 1 }, 1)).toBe('Power module ground');
  });

  it('puts + by an LED’s first leg and − by its second', () => {
    const legs = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(2.54, 0, 0)];
    const [plus, minus] = polarityTags(PARTS['led-red'], legs);
    expect(plus.text).toBe('+');
    expect(plus.world.x).toBeLessThan(0);
    expect(minus.world.x).toBeGreaterThan(2.54);
    expect(polarityTags(PARTS.resistor, legs)).toEqual([]);
  });
});

function createToolsFixture(doc: CircuitDoc = createDoc()) {
  const mockElement = () => ({
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }),
    append: () => {},
    classList: { add: () => {}, remove: () => {} },
    style: {},
    hidden: false,
    className: '',
  });

  if (typeof globalThis.document === 'undefined') {
    (globalThis as any).document = {
      body: mockElement(),
      createElement: () => mockElement(),
    };
  }
  if (typeof globalThis.window === 'undefined') {
    (globalThis as any).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  }

  const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 2000);
  camera.position.set(0, 500, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();

  const store = new Store(doc);

  // A controllable surface point: tests set this to steer moveBoardGroup / surfacePoint().
  let surfacePt = new THREE.Vector3(0, 0, 0);
  const setSurface = (v: THREE.Vector3) => {
    surfacePt = v;
  };

  // Proxy: any property access returns a no-op function or empty value by default;
  // specific overrides are defined below so the tests can actually assert on board geometry.
  const syncBase = {
    layoutVersion: 1,
    occupancy: new Map<string, unknown>(),
    covered: new Set<string>(),
    wires: new Proxy({ restyle: () => {} }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : () => []) }),
    connectivity: { members: () => [] as any[] },
    // Returns the live surfacePt so tests can steer moveBoardGroup.
    surfacePoint: () => surfacePt.clone(),
    boardBounds: (id: string) => {
      const b = store.doc.boards.find((x) => x.id === id);
      if (!b) return null;
      const spec = boardSpec(b.type);
      return new THREE.Box3(
        new THREE.Vector3(b.x - spec.length / 2, 0, b.z - spec.width / 2),
        new THREE.Vector3(b.x + spec.length / 2, 10, b.z + spec.width / 2),
      );
    },
    partOutline: () => new THREE.Box3(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 10, 10)),
  };
  const sync: any = new Proxy(syncBase, {
    get(target, key) {
      if (key in target) return target[key as keyof typeof target];
      return () => null;
    },
  });

  const view: any = {
    overlay: new THREE.Group(),
    world: new THREE.Group(),
    camera,
    onCameraChange: () => {},
    invalidate: () => {},
    rayFrom: () => new THREE.Ray(),
    stopGliding: () => {},
    touchMove: () => {},
    setLoupe: () => {},
    setWheelZooms: () => {},
    fit: () => {},
    panBy: () => {},
    setLeftButtonPans: () => {},
    toggle2D: () => {},
    is2D: false,
    onMode: () => {},
    onTurn: () => {},
    frameFace: () => {},
    peek: () => {},
  };
  const sim: any = {
    onChange: () => {},
    toggleSwitch: () => {},
    setPowerJumper: () => {},
    setDragGlow: () => {},
  };
  const listeners = new Map<string, (e: any) => void>();
  const canvas: any = {
    ...mockElement(),
    addEventListener: (type: string, fn: (e: any) => void) => void listeners.set(type, fn),
    setPointerCapture: () => {},
  };

  const tools = new Tools(view, store, sync, sim, canvas);
  return { tools, store, sync, view, setSurface, listeners };
}

describe('seeing a hole that something stands in front of', () => {
  it('is only while something is aimed at it, and only when it’s really hidden', () => {
    const { tools, sync } = createToolsFixture(createDoc());
    const t = tools as any;
    // Looking straight down from 100 mm at a hole on the board.
    const ray = new THREE.Ray(new THREE.Vector3(0, 100, 0), new THREE.Vector3(0, -1, 0));
    const hole = new THREE.Vector3(0, 8.5, 0);
    const over = (y: number, kind = 'part') => (sync.pickItem = () => ({ kind, id: 'x', point: hole.clone().setY(y) }));
    sync.covered = new Map();
    t.hover = { ref: { board: 'b1', hole: 'a5' }, world: hole };
    t.mode = 'wire';
    over(20);
    expect(t.aimedBehind(ray)).toBe(hole);
    // Plugged in right beside it, or nothing there but the board.
    over(10);
    expect(t.aimedBehind(ray)).toBeNull();
    over(20, 'board');
    expect(t.aimedBehind(ray)).toBeNull();
    over(20);
    t.mode = 'select';
    expect(t.aimedBehind(ray)).toBeNull();
    // Under a part's body there's no hole to plug into.
    t.mode = 'wire';
    sync.covered = new Map([['b1:a5', 'x']]);
    expect(t.aimedBehind(ray)).toBeNull();
  });
});

describe('board group selection and movement', () => {
  it('shift-click-selects multiple boards into a group and toggles them', () => {
    const doc = createDoc();
    // doc starts with b1 at 0, 0. Add a second board b2 at 0, 80.
    doc.boards.push({ id: 'b2', type: 'bb830', x: 0, z: 80 });
    const { tools } = createToolsFixture(doc);

    // Initial click selects b1
    (tools as any).hoverItem = { kind: 'board', id: 'b1' };
    (tools as any).clickSelect(false);
    expect(tools.selection).toEqual({ kind: 'board', id: 'b1' });
    expect(tools.selectionCount).toBe(1);

    // Shift-click on b2 adds it to the group
    (tools as any).hoverItem = { kind: 'board', id: 'b2' };
    (tools as any).clickSelect(true);
    expect((tools as any).group).toEqual([
      { kind: 'board', id: 'b1' },
      { kind: 'board', id: 'b2' },
    ]);
    expect(tools.selectionCount).toBe(2);

    // Shift-clicking b1 removes it from the group, leaving b2 as a single selection
    (tools as any).hoverItem = { kind: 'board', id: 'b1' };
    (tools as any).clickSelect(true);
    expect(tools.selection).toEqual({ kind: 'board', id: 'b2' });
    expect(tools.selectionCount).toBe(1);
  });

  it('box-selects 2+ boards inside the selection rectangle', () => {
    const doc = createDoc();
    doc.boards.push({ id: 'b2', type: 'bb830', x: 0, z: 60 });
    const { tools } = createToolsFixture(doc);

    // Drag a box covering the full viewport which contains both boards
    (tools as any).finishBox({ kind: 'box', x: 0, y: 0, add: false }, { clientX: 800, clientY: 600 } as PointerEvent);
    const selectedIds = (tools as any).group.map((item: any) => item.id);
    expect(selectedIds).toContain('b1');
    expect(selectedIds).toContain('b2');
  });

  it('drags a board-only group together and refuses to merge or overlap onto obstacles', () => {
    const doc = createDoc();
    // b1 at 0, 0 and b2 at 0, 70. Obstacle board b3 at 0, 170.
    doc.boards = [
      { id: 'b1', type: 'bb400', x: 0, z: 0 },
      { id: 'b2', type: 'bb400', x: 0, z: 70 },
      { id: 'b3', type: 'bb400', x: 0, z: 170 },
    ];
    const { tools, store, setSurface } = createToolsFixture(doc);
    (tools as any).setGroup([
      { kind: 'board', id: 'b1' },
      { kind: 'board', id: 'b2' },
    ]);

    // Start drag on b1 from origin; surfacePoint starts at (0,0,0)
    (tools as any).startDrag({ item: { kind: 'board', id: 'b1' } }, new THREE.Vector3(0, 0, 0));
    expect((tools as any).gesture?.kind).toBe('board-group');

    // Drag group to a valid position: pointer moves to z=-40, so group shifts -40 in z
    (tools as any).pointerInside = true;
    setSurface(new THREE.Vector3(0, 0, -40));
    (tools as any).moveBoardGroup((tools as any).gesture);

    // Only their ghosts follow: the boards stay put until they're let go of
    expect((tools as any).gesture.by).toEqual({ x: 0, z: -40 });
    expect(store.doc.boards.map((b) => b.z)).toEqual([0, 70, 170]);

    // Now try to drag group by delta dz=+100: b1 lands at z=100 (clear), but b2 would land at z=170 (collides with b3)
    setSurface(new THREE.Vector3(0, 0, 100));
    (tools as any).moveBoardGroup((tools as any).gesture);

    // The move is refused because b2's destination is blocked by b3
    expect((tools as any).gesture.reason).toBe('Something is in the way');
    // Let go of there, they land at the last valid spot (-40 and 30), and one undo puts them back
    (tools as any).onPointerUp({ button: 0, pointerType: 'mouse' } as PointerEvent);
    expect(store.doc.boards.find((b) => b.id === 'b1')!.z).toBeCloseTo(-40);
    expect(store.doc.boards.find((b) => b.id === 'b2')!.z).toBeCloseTo(30);
    store.undo();
    expect(store.doc.boards.map((b) => b.z)).toEqual([0, 70, 170]);
  });

  it('leaves a group of boards where it was when the drag is cancelled', () => {
    const doc = createDoc();
    doc.boards.push({ id: 'b2', type: 'bb830', x: 0, z: 70 });
    const { tools, store, setSurface } = createToolsFixture(doc);
    const before = JSON.stringify(store.doc.boards);
    (tools as any).setGroup(['b1', 'b2'].map((id) => ({ kind: 'board', id })));
    (tools as any).startDrag({ item: { kind: 'board', id: 'b1' } }, new THREE.Vector3(0, 0, 0));
    (tools as any).pointerInside = true;
    setSurface(new THREE.Vector3(0, 0, -40));
    (tools as any).moveBoardGroup((tools as any).gesture);
    tools.cancel();
    expect((tools as any).gesture).toBeNull();
    expect(JSON.stringify(store.doc.boards)).toBe(before);
  });

  it('confirms mixed board+part selection does not crash and falls back as intended', () => {
    const doc = createDoc();
    doc.parts.push({
      id: 'r1',
      def: 'resistor',
      pins: [
        { board: 'b1', hole: 'a1' },
        { board: 'b1', hole: 'a5' },
      ],
    });
    const { tools } = createToolsFixture(doc);

    // Mixed group with a board and a part
    (tools as any).setGroup([
      { kind: 'board', id: 'b1' },
      { kind: 'part', id: 'r1' },
    ]);

    // Dragging either member should gracefully return without crashing or starting invalid move
    expect(() => {
      (tools as any).startDrag({ item: { kind: 'board', id: 'b1' } }, new THREE.Vector3(0, 0, 0));
    }).not.toThrow();
    expect((tools as any).gesture).toBeNull();

    expect(() => {
      (tools as any).startDrag({ item: { kind: 'part', id: 'r1' } }, new THREE.Vector3(0, 0, 0));
    }).not.toThrow();
    expect((tools as any).gesture).toBeNull();
  });
});

describe('working in 2D', () => {
  /** Tools over a desk where two holes are `apart` px from each other, and what was asked of the view. */
  function flat(apart: number) {
    const made = createToolsFixture();
    const { view, listeners, tools } = made;
    const asked: [string, ...unknown[]][] = [];
    const note =
      (name: string, back?: unknown) =>
      (...args: unknown[]) => {
        asked.push([name, ...args]);
        return back;
      };
    Object.assign(view, {
      is2D: true,
      mmPerPixel: () => 2.54 / apart,
      coveredRight: () => 0,
      coveredLeft: () => 0,
      coveredTop: () => 0,
      coveredBottom: () => 0,
      zoomAt: note('zoomAt'),
      startGlides: () => {},
      undoGlides: note('undoGlides'),
      slideBy: note('slideBy', [0, 0]),
      panBy: note('panBy'),
      fit: note('fit'),
      touchMove: note('touchMove'),
    });
    let now = 1000;
    const send = (type: string, x: number, y: number, after = 16, more: object = {}): void =>
      listeners.get(type)!({
        pointerType: 'touch',
        pointerId: 1,
        button: 0,
        clientX: x,
        clientY: y,
        timeStamp: (now += after),
        preventDefault: () => {},
        ...more,
      });
    const tap = (x: number, y: number, held = 60): void => {
      send('pointerdown', x, y);
      send('pointerup', x, y, held);
    };
    const names = () => asked.map(([name]) => name);
    return { ...made, t: tools as any, asked, names, send, tap };
  }

  it('zooms in at a finger’s tap where the holes are too small to tell apart, and wires where they aren’t', () => {
    const small = flat(5);
    small.t.mode = 'wire';
    small.tap(300, 200);
    expect(small.names()).toEqual(['zoomAt']);
    expect(small.asked[0][1]).toMatchObject({ x: 300, y: 200 });
    // To where a fingertip can pick one.
    expect((small.asked[0][2] as number) * 5).toBeGreaterThanOrEqual(24);

    const big = flat(24);
    big.t.mode = 'wire';
    big.tap(300, 200);
    expect(big.names()).toEqual([]);
  });

  it('leaves a finger that takes its time, aiming by the magnifier, to land where it is', () => {
    const { t, tap, names } = flat(5);
    t.mode = 'wire';
    tap(300, 200, 700);
    expect(names()).toEqual([]);
  });

  it('goes in at a double tap on the desk, and back out to everything at another', () => {
    const far = flat(5);
    far.tap(300, 200);
    expect(far.names()).toEqual([]);
    far.tap(304, 203, 60);
    expect(far.names()).toEqual(['zoomAt']);

    const near = flat(24);
    near.tap(300, 200);
    near.tap(304, 203, 60);
    expect(near.names()).toEqual(['fit']);

    // Two taps in two places are two taps.
    const apart = flat(5);
    apart.tap(300, 200);
    apart.tap(420, 203, 60);
    expect(apart.names()).toEqual([]);
  });

  it('takes a finger to have let go where it was, not where it rolled to as it lifted', () => {
    const { t, send } = flat(24);
    const at: number[] = [];
    t.mode = 'wire';
    const track = t.track.bind(t);
    t.track = (e: { clientX: number }) => (at.push(e.clientX), track(e));
    send('pointerdown', 300, 200);
    for (let i = 0; i < 10; i++) send('pointermove', 340, 200, 30);
    send('pointermove', 346, 203, 10);
    send('pointerup', 348, 204, 8);
    expect(at.at(-1)).toBe(340);
    // Still on its way somewhere, it lands where it lifts.
    send('pointerdown', 300, 200);
    for (let i = 1; i <= 10; i++) send('pointermove', 300 + 12 * i, 200);
    send('pointerup', 420, 200, 8);
    expect(at.at(-1)).toBe(420);
  });

  it('pans by two fingers without zooming, till they really open or close', () => {
    const { send, asked } = flat(24);
    const other = { pointerId: 2 };
    send('pointerdown', 300, 300);
    send('pointerdown', 400, 300, 16, other);
    for (let i = 1; i <= 5; i++) {
      send('pointermove', 300 + 10 * i, 300);
      send('pointermove', 400 + 10 * i + (i % 2) * 3, 300, 16, other);
    }
    expect(asked.every(([name, , , twist, pinch]) => name === 'touchMove' && !twist && !pinch)).toBe(true);
    for (let i = 1; i <= 5; i++) send('pointermove', 450 + 10 * i, 300, 16, other);
    expect(asked.at(-1)![4]).toBe(true);
  });

  it('moves the desk by a trackpad and zooms by a mouse, and turns a knob only by a wheel on it', () => {
    const { t, send, names, asked } = flat(24);
    const wheel = (e: object, after = 300) =>
      send('wheel', 300, 200, after, { deltaX: 0, deltaY: 0, deltaMode: 0, wheelDeltaY: 0, ...e });
    wheel({ deltaX: 3, deltaY: 9, wheelDeltaY: -9 });
    expect(asked.at(-1)).toEqual(['slideBy', -3, -9]);
    wheel({ deltaY: -100, wheelDeltaY: 120 });
    expect(names()).toEqual(['slideBy', 'zoomAt']);
    // What looked like a notch was a slide beginning: its zoom is taken back.
    wheel({ deltaY: 41, wheelDeltaY: -41 }, 16);
    expect(names().slice(2)).toEqual(['undoGlides', 'slideBy']);
    asked.length = 2;
    let turned = 0;
    t.turnMeter = () => turned++;
    t.hoverItem = { kind: 'meter', id: 'm1', dial: true };
    wheel({ deltaY: 2, deltaX: 1 });
    expect(turned).toBe(0);
    wheel({ deltaY: 100, wheelDeltaY: -120 });
    expect(turned).toBe(1);
    expect(names()).toEqual(['slideBy', 'zoomAt', 'slideBy']);
  });

  it('turns a knob by a mouse’s wheel with Shift held, and whatever the wheel is set to do on the desk', () => {
    const { t, send, names } = flat(24);
    const knob = (e: object): unknown => {
      const set: unknown[] = [];
      t.setSupply = (_: string, to: unknown) => set.push(to);
      t.supplyValue = () => 5;
      t.hoverItem = { kind: 'supply', id: 's1', knob: 'volts' };
      send('wheel', 300, 200, 300, { deltaX: 0, deltaY: 0, deltaMode: 0, wheelDeltaY: 0, ...e });
      return set[0];
    };
    const plain = knob({ deltaY: -100, wheelDeltaY: 120 });
    expect(plain).toBeDefined();
    const coarse = knob({ deltaY: -100, wheelDeltaY: 120, shiftKey: true });
    expect(coarse).toEqual({ volts: 6 });
    expect(coarse).not.toEqual(plain);
    // Some browsers turn it sideways themselves.
    expect(knob({ deltaX: -100, wheelDeltaX: 120, shiftKey: true })).toEqual(coarse);
    t.wheel.setting = 'moves';
    expect(knob({ deltaY: -100, wheelDeltaY: 120 })).toEqual(plain);
    expect(names()).toEqual([]);
    // Fingers sliding over it still move the desk.
    expect(knob({ deltaX: 1, deltaY: 3, wheelDeltaY: -3 })).toBeUndefined();
    expect(names()).toEqual(['slideBy']);
  });

  it('knows a mouse in Firefox, which counts in lines only if asked for the unit before the distance', () => {
    const { t, names } = flat(24);
    let lines: boolean | null = null;
    // A quarter of a notch, from a wheel that turns smoothly: only the unit tells it from a trackpad.
    t.onWheel({
      get deltaMode() {
        return (lines ??= true) ? 1 : 0;
      },
      get deltaY() {
        return (lines ??= false) ? 0.75 : 25;
      },
      deltaX: 0,
      wheelDeltaY: -30,
      timeStamp: 5000,
      clientX: 300,
      clientY: 200,
      preventDefault: () => {},
    });
    expect(names()).toEqual(['zoomAt']);
  });

  it('takes a finger that had rested to have let go where it rested, though it sent nothing the while', () => {
    const { t, send } = flat(24);
    const at: number[] = [];
    t.mode = 'wire';
    const track = t.track.bind(t);
    t.track = (e: { clientX: number }) => (at.push(e.clientX), track(e));
    send('pointerdown', 300, 200);
    send('pointermove', 340, 200, 30);
    send('pointermove', 343, 201, 600);
    send('pointermove', 346, 203, 16);
    send('pointerup', 346, 203, 4);
    expect(at.at(-1)).toBe(340);
  });

  it('puts a carried supply’s leads in like any wire: in to tell the holes apart, and never as a double tap', () => {
    const lead = (apart: number) => {
      const made = flat(apart);
      const put: number[] = [];
      made.t.dragIn = { kind: 'supply', at: null, carried: true };
      made.t.track = (e: { clientX: number }) => {
        made.t.hover = { ref: { board: 'b1', hole: `a${e.clientX}` }, world: new THREE.Vector3() };
      };
      made.t.refresh = () => {};
      made.t.click = () => put.push(1);
      return { ...made, put };
    };
    const small = lead(5);
    small.tap(300, 200);
    expect(small.names()).toEqual(['zoomAt']);
    expect(small.put).toHaveLength(0);
    const big = lead(24);
    big.tap(300, 200);
    big.tap(312, 200);
    expect(big.put).toHaveLength(2);
    expect(big.names()).toEqual([]);
  });

  it('doesn’t slide the desk from under a finger put down at the edge, wherever the one before was', () => {
    const frames: ((now: number) => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => frames.push(fn));
    vi.stubGlobal('window', { ...window, setTimeout: () => 0 });
    vi.stubGlobal('clearTimeout', () => {});
    try {
      const { t, send, names } = flat(24);
      t.mode = 'wire';
      t.pending = { ref: { board: 'b1', hole: 'a1' }, world: new THREE.Vector3() };
      const wait = (ms: number): void => {
        const from = performance.now();
        for (let at = 0; at <= ms; at += 16) for (const fn of frames.splice(0)) fn(from + at);
      };
      const rest = (): void => {
        send('pointermove', 793, 300);
        send('pointermove', 792, 300);
        wait(600);
      };
      send('pointerdown', 400, 300);
      send('pointermove', 401, 300);
      send('pointerup', 401, 300);
      t.pending = { ref: { board: 'b1', hole: 'a1' }, world: new THREE.Vector3() };
      send('pointerdown', 792, 300);
      rest();
      expect(names()).not.toContain('slideBy');
      send('pointerup', 792, 300);
      // Brought there from the middle, it does.
      t.pending = { ref: { board: 'b1', hole: 'a1' }, world: new THREE.Vector3() };
      send('pointerdown', 400, 300);
      send('pointermove', 420, 300);
      rest();
      expect(names()).toContain('slideBy');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('draws a wire from where its post is by now, though the instrument has lain down since', () => {
    const { t, sync } = flat(24);
    const start = { ref: { board: 's1', hole: '+' }, world: new THREE.Vector3(0, 18, 0) };
    t.pending = start;
    expect(t.placeOf(start).y).toBe(18);
    sync.holeWorld = () => new THREE.Vector3(0, 28, -26);
    expect(t.placeOf(start).y).toBe(28);
    t.markers.setStart = vi.fn();
    t.refresh();
    expect(t.markers.setStart.mock.calls.at(-1)[0].y).toBe(28);
  });

  it('moves nothing by the arrow keys where the circuit is only played', () => {
    const { t, asked, store } = flat(24);
    t.playOnly = true;
    t.selection = { kind: 'board', id: store.doc.boards[0].id };
    const was = JSON.stringify(store.doc);
    t.onKeyDown({ key: 'ArrowRight', code: 'ArrowRight', target: null, preventDefault: () => {} });
    expect(JSON.stringify(store.doc)).toBe(was);
    expect(asked).toEqual([['panBy', -90, 0]]);
  });

  it('pans by the arrow keys with nothing selected', () => {
    const { t, asked } = flat(24);
    const key = (k: string) =>
      t.onKeyDown({ key: k, code: k, target: null, preventDefault: () => {}, ctrlKey: false, metaKey: false });
    key('ArrowRight');
    key('ArrowUp');
    expect(asked).toEqual([
      ['panBy', -90, 0],
      ['panBy', 0, 90],
    ]);
  });
});

describe('instruments kept out of each other', () => {
  const SIZES = { scopes: SCOPE_SIZE, supplies: SUPPLY_SIZE, generators: GENERATOR_SIZE, meters: METER_SIZE };
  /** Any two cases, or a case and a board, that are inside each other as they stand in 3D. */
  function clashes(doc: CircuitDoc): string[] {
    const boxes = [
      ...Object.entries(SIZES).flatMap(([list, size]) =>
        ((doc as any)[list] ?? []).map((o: any) => ({ ...o, w: size.x, d: size.z })),
      ),
      ...doc.boards.map((b) => ({ ...b, w: boardSpec(b.type).length, d: boardSpec(b.type).width })),
    ];
    return boxes.flatMap((a, i) =>
      boxes
        .slice(i + 1)
        .filter((b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.05 && Math.abs(a.z - b.z) < (a.d + b.d) / 2 - 0.05)
        .map((b) => `${a.id} in ${b.id}`),
    );
  }

  // Lying on their backs in 2D they're shallower than they stand, so there they'd look clear when they aren't.
  it.each([true, false])('wherever they’re dragged, in 2D: %s', (is2D) => {
    const doc = createDoc();
    doc.scopes = [{ id: 'scope', x: -120, z: -180, timebase: 0.1, voltsPerDiv: 2 } as ScopeDoc];
    doc.supplies = [{ id: 'supply', x: 60, z: -180, volts: 5, limit: 1 }];
    doc.generators = [{ id: 'generator', x: -240, z: 60, hz: 1000, volts: 2, offset: 0, wave: 'sine' }];
    doc.meters = [{ id: 'meter', x: 200, z: -150, mode: 'dcv' }];
    expect(clashes(doc)).toEqual([]);
    const { tools, store, view, setSurface } = createToolsFixture(doc);
    view.is2D = is2D;
    const t = tools as any;
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let moved = 0;
    for (let n = 0; n < 400; n++) {
      const d = store.doc;
      const all = [...d.scopes!, ...d.supplies!, ...d.generators!, ...d.meters!];
      const own = all[Math.floor(random() * all.length)];
      const onto = [...all, ...d.boards].filter((o) => o.id !== own.id)[Math.floor(random() * all.length)];
      const was = { x: own.x, z: own.z };
      t.gesture = { kind: 'instrument', x: 0, y: 0, id: own.id, from: new THREE.Vector3(), was, moved: false };
      const to = { x: onto.x - own.x + (random() - 0.5) * 140, z: onto.z - own.z + (random() - 0.5) * 180 };
      for (let k = 1; k <= 4; k++) {
        setSurface(new THREE.Vector3((to.x * k) / 4, 0, (to.z * k) / 4));
        t.moveInstrument(t.gesture);
        expect(clashes(store.doc)).toEqual([]);
      }
      t.gesture = null;
      const now = [...store.doc.scopes!, ...store.doc.supplies!, ...store.doc.generators!, ...store.doc.meters!];
      if (now.find((o) => o.id === own.id)!.x !== was.x) moved++;
    }
    expect(moved).toBeGreaterThan(300);
  });

  it('shows the desk one takes up standing while something’s moved in 2D, and only then', () => {
    const doc = createDoc();
    doc.supplies = [{ id: 'supply', x: 60, z: -180, volts: 5, limit: 1 }];
    // As tall as it's deep: on its back it covers all it does standing.
    doc.scopes = [{ id: 'scope', x: -120, z: -180, timebase: 0.1, voltsPerDiv: 2 } as ScopeDoc];
    const { tools, view } = createToolsFixture(doc);
    const t = tools as any;
    const shown = (): THREE.Box3[] => t.deskTaken();
    const drag = { kind: 'instrument', x: 0, y: 0, id: 'supply', from: new THREE.Vector3(), was: { x: 60, z: -180 } };
    view.is2D = true;
    expect(shown()).toEqual([]);
    t.gesture = { ...drag, moved: false };
    expect(shown()).toEqual([]);
    t.gesture = { ...drag, moved: true };
    const [box, ...rest] = shown();
    expect(rest).toEqual([]);
    // From the back of the standing case to the top edge of the lying one.
    expect(box.min.z).toBeCloseTo(-180 - SUPPLY_SIZE.z / 2, 9);
    expect(box.max.z).toBeCloseTo(-180 + SUPPLY_SIZE.z / 2 - SUPPLY_SIZE.y, 9);
    expect(box.max.x - box.min.x).toBeCloseTo(SUPPLY_SIZE.x, 9);
    view.is2D = false;
    expect(shown()).toEqual([]);
    // One being brought in shows its own as well.
    view.is2D = true;
    t.gesture = null;
    t.dragIn = { kind: 'generator', at: { x: 0, z: 200 } };
    expect(shown()).toHaveLength(2);
  });
});

describe('undo and the bench instruments', () => {
  it('leaves their knobs, dials and keys where they were turned, and takes back what was set on their cards', () => {
    const doc = createDoc();
    doc.supplies = [{ id: 's1', x: 0, z: 120, volts: 5, limit: 1 }];
    doc.meters = [{ id: 'm1', x: 150, z: 120, mode: 'dcv' }];
    doc.scopes = [{ id: 'o1', x: 300, z: 120, timebase: 0.1, voltsPerDiv: 2 }];
    doc.generators = [{ id: 'g1', x: 450, z: 120, wave: 'square', hz: 1000, volts: 5, offset: 2.5 }];
    const { tools, store } = createToolsFixture(doc);
    store.update((d) => void d.wires.push({ id: 'w1', a: h('a1'), b: h('a5'), color: 'red' }));
    tools.setSupply('s1', { limit: 2 });
    tools.setMeter('m1', 'ohm');
    tools.setScope('o1', { timebase: 1, trigger: { edge: 'fall' } });
    tools.setGenerator('g1', { hz: 50 });
    tools.setSupply('s1', { volts: 9 }, true);
    tools.setGenerator('g1', { volts: 2 }, true);
    for (let i = 0; i < 3; i++) store.undo();
    expect(store.doc.wires).toEqual([]);
    expect(store.doc.supplies![0]).toMatchObject({ volts: 5, limit: 2 });
    expect(store.doc.meters![0].mode).toBe('ohm');
    expect(store.doc.scopes![0]).toMatchObject({ timebase: 1, trigger: { edge: 'fall' } });
    expect(store.doc.generators![0]).toMatchObject({ hz: 50, volts: 5 });
  });
});
