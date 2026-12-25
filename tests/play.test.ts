// A circuit that's played by whoever comes by: everything in it can be looked at, and nothing they do changes it.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Simulation } from '../src/app/simulation';
import { Store } from '../src/app/store';
import { programmable, sourceOf, type Build } from '../src/code/programs';
import type { CodeState } from '../src/code/protocol';
import { CodeSession } from '../src/code/session';
import { createDoc, type CircuitDoc, type HoleRef, type PartDoc } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { invitation, toTry } from '../src/play/playables';
import { settle, type Box } from '../src/ui/notes';
import { FakeStorage } from './helpers/account';
import { desk, useDesk } from './helpers/desk';

const compile = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('../src/code/arduino/compiler', () => ({ compileSketch: compile }));

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });

/** Two buttons, a knob, a resistor, an LED and a wire on a board, with a bench supply and a note. */
function circuit(): CircuitDoc {
  const doc = createDoc();
  const button = (id: string, col: number): PartDoc => ({
    id,
    def: 'button',
    pins: [h(`f${col}`), h(`e${col}`), h(`f${col + 2}`), h(`e${col + 2}`)],
  });
  doc.parts.push(
    { id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 470 },
    { id: 'd1', def: 'led-red', pins: [h('c14'), h('c15')] },
    button('s1', 20),
    button('s2', 26),
    { id: 'p1', def: 'pot', pins: [h('b40'), h('b41'), h('b42')], value: 10_000 },
  );
  doc.wires.push({ id: 'w1', a: h('b10'), b: h('B+1'), color: 'green' });
  doc.supplies = [{ id: 'v1', x: 0, z: 120, volts: 5, limit: 1 }];
  doc.notes = [{ id: 'n1', at: h('a14'), text: 'Glows' }];
  doc.nextId = 10;
  return doc;
}

describe('the store of a played circuit', () => {
  it('takes what a hand does at the bench, and no edit', () => {
    const store = new Store(circuit());
    store.playedOnly = true;
    const before = JSON.stringify(store.doc);
    store.update((doc) => void doc.parts.pop());
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    store.update((doc) => void (doc.parts[4].state = 900), { history: false });
    expect(store.doc.parts[4].state).toBe(900);
  });

  it('takes another circuit in its place, which can’t be edited either', () => {
    const store = new Store(circuit());
    store.playedOnly = true;
    store.replace(createDoc());
    expect(store.doc.parts).toEqual([]);
    store.update((doc) => void (doc.name = 'Mine'));
    expect(store.doc.name).toBeUndefined();
  });

  it('is kept nowhere, and what it was read from stays as it was', () => {
    const storage = new FakeStorage();
    vi.stubGlobal('localStorage', storage);
    vi.useFakeTimers();
    const saved = JSON.parse(JSON.stringify(circuit())) as object;
    const before = JSON.stringify(saved);
    const read = readDoc(saved);
    if ('error' in read) throw new Error(read.error);
    const store = new Store(read.doc);
    store.playedOnly = true;
    store.update(
      (doc) => {
        for (const p of doc.parts) p.state = 1;
        doc.supplies![0].volts = 12;
      },
      { history: false },
    );
    vi.runAllTimers();
    vi.useRealTimers();
    expect(JSON.stringify(saved)).toBe(before);
    expect(storage.items.size).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe('the desk of a played circuit', () => {
  beforeEach(() => useDesk());

  function visited() {
    const d = desk(circuit());
    d.tools.visit();
    return { ...d, before: JSON.stringify(d.store.doc), now: () => JSON.stringify(d.store.doc) };
  }

  it('has a card for what’s clicked, one thing at a time, and Esc puts it away', () => {
    const d = visited();
    d.point('a12');
    d.click();
    expect(d.tools.selection).toMatchObject({ kind: 'part', id: 'r1' });
    d.tools.select({ kind: 'part', id: 'd1' });
    d.point('a12');
    d.click({ shiftKey: true });
    expect(d.tools.selection).toMatchObject({ id: 'r1' });
    expect(d.tools.group).toEqual([]);
    d.key('Escape');
    expect(d.tools.hasSelection).toBe(false);
    expect(d.now()).toBe(d.before);
  });

  it('keeps a board in one piece however often it’s clicked', () => {
    const d = visited();
    for (const hole of ['j55', 'j55', 'T+40', 'T+40']) {
      d.point(hole);
      d.click();
    }
    expect(d.tools.selection?.kind).toBe('board');
    expect(d.now()).toBe(d.before);
  });

  it('isn’t changed by any key, with something picked or not', () => {
    const d = visited();
    const keys = 'abcdefghijklmnopqrstuvwxyz0123456789[].,/ '.split('');
    for (const pick of [
      null,
      { kind: 'part', id: 'r1' },
      { kind: 'wire', id: 'w1' },
      { kind: 'board', id: 'b1' },
    ] as const)
      for (const key of [...keys, 'Delete', 'Backspace', 'ArrowLeft', 'ArrowUp', 'Enter', 'Tab'])
        for (const ctrl of [false, true]) {
          if (pick) d.tools.select(pick);
          else d.tools.deselect();
          d.point('a20');
          d.key(key, ctrl);
          d.click();
        }
    expect(d.now()).toBe(d.before);
    expect(d.tools.mode).toBe('select');
  });

  it('isn’t changed by what a card’s buttons do in the workbench', () => {
    const d = visited();
    const { tools } = d;
    for (const id of ['r1', 'd1', 'p1']) {
      tools.select({ kind: 'part', id });
      tools.setValue(1000);
      tools.rotate();
      tools.setDef('resistor-half');
      tools.deleteSelection();
    }
    tools.select({ kind: 'wire', id: 'w1' });
    tools.setWireColor('red');
    tools.toggleProbe(h('a10'));
    tools.cut();
    tools.duplicate();
    tools.undo();
    expect(d.now()).toBe(d.before);
  });

  it('stays put however it’s dragged', () => {
    const d = visited();
    const to = d.sync.holeWorld(h('a30'))!;
    const supply = new THREE.Vector3(0, 10, 120);
    for (const from of ['a12', 'b10', 'j55', supply])
      for (const more of [{}, { shiftKey: true }, { altKey: true }, { pointerType: 'touch' }]) {
        d.point(from);
        d.click();
        d.drag(from, to, more);
        d.drag(from, to, more);
      }
    expect(d.now()).toBe(d.before);
  });

  it('leaves the keys to code that’s being read', () => {
    const d = visited();
    d.tools.select({ kind: 'part', id: 'r1' });
    const inCode = { closest: (what: string) => (what === '.cm-editor' ? {} : null) };
    d.key('Escape', false, inCode);
    expect(d.tools.hasSelection).toBe(true);
    d.key('Escape');
    expect(d.tools.hasSelection).toBe(false);
  });

  it('lights several instruments as it does several parts', () => {
    const d = visited();
    d.store.update((doc) => void doc.supplies!.push({ id: 'v2', x: 200, z: 120, volts: 5, limit: 1 }), {
      history: false,
    });
    const lit = (): number => (d.view.overlay as THREE.Group).children.length;
    const before = lit();
    d.tools.point(['v1', 'v2'].map((id) => ({ kind: 'supply', id })));
    expect(lit()).toBe(before + 1);
    d.tools.point([]);
    expect(lit()).toBe(before);
  });

  it('turns the knobs of an instrument, which is no edit', () => {
    const d = visited();
    d.tools.setSupply('v1', { volts: 9 }, true);
    expect(d.store.doc.supplies![0].volts).toBe(9);
    expect(d.store.canUndo).toBe(false);
  });

  it('says what’s under the pointer, and nothing of a board', () => {
    const d = visited();
    d.point('a12');
    expect(d.tools.pointedThing).toMatchObject({ kind: 'part', id: 'r1' });
    d.point('j55');
    expect(d.tools.pointedThing).toBeNull();
  });
});

describe('what there is to try', () => {
  it('is what’s worked by hand first, then the bench', () => {
    const tries = toTry(circuit());
    expect(tries.map((t) => [t.text, t.things.map((x) => x.ref).join()])).toEqual([
      ['Press the buttons', 'S1,S2'],
      ['Turn the knob', expect.stringMatching(/1$/)],
      ['Turn the bench supply up or down', 'PS1'],
    ]);
    const first = invitation(tries)!;
    expect(first.text).toBe('Press the buttons, turn the knob: they’re lit up now');
    expect(first.things.map((t) => t.id)).toEqual(['s1', 's2', 'p1']);
  });

  it('is nothing in a circuit with nothing to press', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 470 });
    expect(toTry(doc)).toEqual([]);
    expect(invitation([])).toBeNull();
  });
});

describe('the code of a played circuit', () => {
  const pins = (n: number): HoleRef[] => Array.from({ length: n }, () => h('a1'));
  const nano = (more: Partial<PartDoc> = {}): PartDoc => ({ id: 'u', def: 'nano', pins: pins(30), ...more });
  const rom = (more: Partial<PartDoc> = {}): PartDoc => ({ id: 'u', def: 'AT28C256', pins: pins(28), ...more });

  beforeEach(() => {
    compile.mockClear();
    vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => {} });
    vi.stubGlobal('document', { hidden: false, addEventListener: () => {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  function open(part: PartDoc) {
    const doc = createDoc();
    doc.parts.push(part);
    const typed: string[] = [];
    const store = new Store(doc);
    const states: CodeState[] = [];
    const sim = {
      isOn: true,
      result: { mcus: new Map([['u', { serial: 'hello' }]]) },
      typeSerial: (_: string, text: string) => void typed.push(text),
    } as unknown as Simulation;
    const session = new CodeSession(store, sim, (s) => states.push(s), true);
    session.open('u');
    return { store, session, typed, state: () => states.at(-1)!, before: JSON.stringify(store.doc) };
  }

  it('is what the part runs, never the editor’s example', () => {
    expect(sourceOf(rom({ data: 'AA==' }))).toEqual({ missing: expect.stringContaining('didn’t come') });
    expect(sourceOf(rom())).toEqual({ missing: expect.stringContaining('no program') });
    expect(sourceOf(nano({ firmware: 'AA==' }))).toHaveProperty('missing');
    expect(sourceOf(nano())).toHaveProperty('source');
  });

  it('is what’s on the part, whatever was typed after it', () => {
    const typed = 'print("not saved to it")';
    const runs = 'print("runs")';
    const pico = (more: Partial<PartDoc>): PartDoc => ({ id: 'u', def: 'pico', pins: pins(40), ...more });
    expect(sourceOf(pico({ source: typed, data: btoa(runs) }))).toEqual({ source: runs });
    // Never written, a Nano still runs the sketch it comes with.
    expect(sourceOf(nano({ source: 'void loop() {}' }))).toEqual(sourceOf(nano()));
    // With only the typed code to show, it says it isn't what's there.
    expect(sourceOf(pico({ source: typed }))).toEqual({ source: typed, unlike: expect.any(String) });
    expect(sourceOf(rom({ source: 'NOP', data: 'AA==' }))).toEqual({ source: 'NOP', unlike: expect.any(String) });
    const { image } = programmable(rom())!.code!.build('NOP', rom(), () => {}) as Build;
    expect(image).toBeTruthy();
    expect(sourceOf(rom({ source: 'NOP', data: image! }))).toEqual({ source: 'NOP' });
  });

  it('is read without fetching the compiler, and says why when it isn’t there', () => {
    const d = open(nano({ source: 'void setup() {}', firmware: 'AA==' }));
    expect(d.state()).toMatchObject({ readOnly: true, choices: null, file: null, serial: 'hello' });
    expect(d.state().editor?.source).toBe('void setup() {}');
    expect(open(nano({ firmware: 'AA==' })).state()).toMatchObject({ editor: null, missing: expect.any(String) });
    expect(compile).not.toHaveBeenCalled();
  });

  it('takes what’s typed into the serial monitor and nothing else', () => {
    const d = open(nano({ source: 'void setup() {}' }));
    const { circuit: at } = d.state();
    d.session.handle({ do: 'source', circuit: at, part: 'u', seq: 1, source: 'void loop() {}' });
    d.session.handle({ do: 'write' });
    d.session.handle({ do: 'file', name: 'x.hex', data: '' });
    d.session.handle({ do: 'baud', baud: 300 });
    d.session.close();
    expect(JSON.stringify(d.store.doc)).toBe(d.before);
    expect(compile).not.toHaveBeenCalled();
    d.session.open('u');
    d.session.handle({ do: 'serial', text: 'hi\n' });
    expect(d.typed).toEqual(['hi\n']);
  });
});

describe('notes that are only read', () => {
  const room = { w: 375, h: 500 };
  const label = (x: number, y: number): Box => ({ x, y, w: 200, h: 40 });
  const inView = (b: Box): boolean => b.x >= 0 && b.y >= 0 && b.x + b.w <= room.w && b.y + b.h <= room.h;

  it('stay wholly in view at the edges while their hole is', () => {
    for (const [x, y] of [
      [10, 200],
      [370, 200],
      [200, 5],
      [370, 495],
    ] as const)
      expect(inView(settle(label(x - 100, y - 54), [x, y], room, [])), `${x}, ${y}`).toBe(true);
  });

  it('go to the other side of the others when there’s no room on theirs', () => {
    const first = settle(label(100, 0), [200, 50], room, []);
    const second = settle(label(100, 0), [200, 50], room, [first]);
    expect(inView(second)).toBe(true);
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.h);
  });

  it('go out of view with their hole', () => {
    expect(settle(label(-300, 100), [-200, 154], room, []).x).toBe(-300);
  });
});

describe('what’s fetched to play a circuit', () => {
  /** Every file of ours that comes with `file`, leaving out types and what's fetched later. */
  function comesWith(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const [, names, from] of text.matchAll(
      /^(?:import|export)\s+(?!type\b)(?:([^;'"]*?)\s+from\s+)?'(\.[^']+)'/gm,
    )) {
      const all = /^\{([^}]*)\}$/s
        .exec(names?.trim() ?? '')?.[1]
        .split(',')
        .map((n) => n.trim());
      if (all?.filter(Boolean).every((n) => n.startsWith('type '))) continue;
      const path = `${join(dirname(file), from).replaceAll('\\', '/')}.ts`;
      if (existsSync(path)) comesWith(path, seen);
    }
    return seen;
  }

  it('is a small start, then the desk, without My circuits, the account, the code editor or the schematic', () => {
    const player = comesWith('src/play/player.ts');
    expect(player).toContain('src/app/tools/tools.ts');
    const unwanted = [
      'src/app/circuits.ts',
      'src/app/desk-keeper.ts',
      'src/community/account.ts',
      'src/community/supabase.ts',
      'src/community/sync.ts',
      'src/code/editor.ts',
      'src/code/view.ts',
      'src/ui/library.ts',
      'src/ui/schematic-view.ts',
    ];
    for (const file of unwanted) expect(existsSync(file), file).toBe(true);
    expect(unwanted.filter((file) => player.has(file))).toEqual([]);
    expect(comesWith('src/play/play.ts').size).toBeLessThan(15);
  });
});
