import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { FakeStorage } from './helpers/account';
import { holesOf, useDesk } from './helpers/desk';

const KEY = 'bredbord/copied';
const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });

/** A chip, a resistor and a red LED in a row with a wire between them, and a meter with a lead on the resistor. */
function circuit(): CircuitDoc {
  const doc = createDoc();
  const chip = Array.from({ length: 14 }, (_, i) => h(i < 7 ? `f${30 + i}` : `e${36 - (i - 7)}`));
  doc.parts.push(
    { id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 470 },
    { id: 'd1', def: 'led-red', pins: [h('c14'), h('c15')] },
    { id: 'u1', def: '74LS00', pins: chip },
  );
  doc.wires.push({ id: 'w1', a: h('b10'), b: h('B+1'), color: 'green' });
  doc.meters = [{ id: 'm1', x: 0, z: 120, mode: 'dcv' }];
  doc.wires.push({ id: 'w2', a: { board: 'm1', hole: 'V' }, b: h('b14'), color: 'red' });
  doc.nextId = 10;
  return doc;
}

let storage: FakeStorage;

/** A page opened anew, with what the browser's storage holds, on a circuit. */
async function open(doc?: CircuitDoc) {
  vi.resetModules();
  const { desk } = await import('./helpers/desk');
  return desk(doc);
}

beforeEach(() => {
  useDesk();
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
});

describe('cutting', () => {
  it('takes a part off and puts it down where it’s pasted, in one undo step each', async () => {
    const d = await open(circuit());
    const before = JSON.stringify(d.store.doc);
    d.tools.select({ kind: 'part', id: 'r1' });
    d.key('x', true);
    expect(d.store.doc.parts.map((p) => p.id)).toEqual(['d1', 'u1']);
    expect(d.tools.hasSelection).toBe(false);
    expect(d.said.at(-1)).toContain('Ctrl+V');
    // Nothing's on the pointer, so undo brings it straight back.
    d.key('z', true);
    expect(JSON.stringify(d.store.doc.parts)).toBe(JSON.stringify(JSON.parse(before).parts));
    d.tools.select({ kind: 'part', id: 'r1' });
    d.key('x', true);
    d.key('v', true);
    d.point('a20');
    d.click();
    expect(d.store.doc.parts.at(-1)).toMatchObject({ def: 'resistor', value: 470 });
    expect(holesOf(d.store.doc.parts.at(-1)!)).toBe('a20 a24');
    d.key('z', true);
    expect(d.store.doc.parts).toHaveLength(2);
  });

  it('takes a wire on its own, and a chip, which goes back across the channel', async () => {
    const d = await open(circuit());
    d.tools.select({ kind: 'wire', id: 'w1' });
    d.key('x', true);
    expect(d.store.doc.wires.map((w) => w.id)).toEqual(['w2']);
    d.key('v', true);
    d.point('b20');
    d.click();
    expect(d.store.doc.wires.at(-1)).toMatchObject({ color: 'green' });
    expect(holesOf(d.store.doc.wires.at(-1)!)).toMatch(/^b20 B\+/);

    d.tools.select({ kind: 'part', id: 'u1' });
    d.key('x', true);
    expect(d.store.doc.parts.map((p) => p.id)).toEqual(['r1', 'd1']);
    d.key('v', true);
    d.point('e40');
    d.click();
    const was = circuit().parts[2].pins.map((p) => [p.hole[0], Number(p.hole.slice(1))] as const);
    const now = d.store.doc.parts.at(-1)!.pins.map((p) => [p.hole[0], Number(p.hole.slice(1))] as const);
    const along = now[0][1] - was[0][1];
    expect(along).toBeGreaterThan(5);
    expect(now).toEqual(was.map(([row, col]) => [row, col + along]));
  });

  it('takes a group, and a board with everything on it', async () => {
    const d = await open(circuit());
    d.key('a', true);
    d.key('x', true);
    expect([d.store.doc.parts.length, d.store.doc.wires.length]).toEqual([0, 0]);
    d.key('z', true);
    expect([d.store.doc.parts.length, d.store.doc.wires.length]).toEqual([3, 2]);

    d.tools.select({ kind: 'board', id: 'b1' });
    d.key('x', true);
    expect(d.store.doc.boards).toEqual([]);
    expect(d.store.doc.meters).toHaveLength(1);
    // The meter's lead was on it, and isn't in the copy.
    expect(d.said.at(-1)).toContain('but not what reached off it');
    d.key('v', true);
    expect(d.store.doc.boards).toHaveLength(1);
    expect(d.store.doc.parts.map((p) => p.def)).toEqual(['resistor', 'led-red', '74LS00']);
    expect(d.store.doc.wires.map((w) => w.color)).toEqual(['green']);
  });

  it('takes two boards with the wires between them', async () => {
    const doc = circuit();
    doc.boards.push({ id: 'b2', type: 'bb400', x: 0, z: 70 });
    doc.wires.push({ id: 'w3', a: h('j20'), b: h('a20', 'b2'), color: 'blue' });
    const d = await open(doc);
    d.tools.pick([
      { kind: 'board', id: 'b1' },
      { kind: 'board', id: 'b2' },
    ]);
    d.key('x', true);
    expect(d.store.doc.boards).toEqual([]);
    d.key('v', true);
    expect(d.store.doc.boards.map((b) => b.type)).toEqual(['bb830', 'bb400']);
    const [first, second] = d.store.doc.boards.map((b) => b.id);
    expect(d.store.doc.wires.find((w) => w.color === 'blue')).toMatchObject({
      a: { board: first, hole: 'j20' },
      b: { board: second, hole: 'a20' },
    });
  });

  it('leaves what can’t be copied where it is, and says so', async () => {
    const d = await open(circuit());
    d.tools.select({ kind: 'meter', id: 'm1' });
    d.key('x', true);
    expect(d.store.doc.meters).toHaveLength(1);
    expect(d.said.at(-1)).toContain('can’t be cut');
  });
});

describe('what’s copied', () => {
  it('is still there after a reload, and on another circuit, with a program’s code and a value', async () => {
    const doc = circuit();
    doc.parts.push({
      id: 'n1',
      def: 'nano',
      pins: Array.from({ length: 30 }, (_, i) => h(i < 15 ? `h${40 + i}` : `d${54 - (i - 15)}`)),
      source: 'void setup() { /* mine */ }',
    } as CircuitDoc['parts'][number]);
    doc.parts = doc.parts.filter((p) => p.id !== 'u1');
    let d = await open(doc);
    d.tools.select({ kind: 'part', id: 'n1' });
    d.key('c', true);

    d = await open(createDoc());
    expect(d.tools.canPaste).toBe(true);
    d.key('v', true);
    d.point('d10');
    d.click();
    expect(d.store.doc.parts).toHaveLength(1);
    expect(d.store.doc.parts[0]).toMatchObject({ def: 'nano', source: 'void setup() { /* mine */ }' });
  });

  it('leaves out a lead to an instrument that isn’t on the other desk, and says so', async () => {
    let d = await open(circuit());
    d.key('a', true);
    d.key('c', true);
    d = await open(createDoc());
    d.key('v', true);
    expect(d.said.at(-1)).toContain('Without a wire');
    d.point('a10');
    d.click();
    expect([d.store.doc.parts.length, d.store.doc.wires.length]).toEqual([3, 1]);
  });

  it('leaves out a lead to a scope with four channels where the one by that name has two', async () => {
    const scoped = (set: object): CircuitDoc => {
      const doc = circuit();
      doc.meters = undefined;
      doc.scopes = [{ id: 'o1', x: 0, z: 120, timebase: 0.1, voltsPerDiv: 2, ...set }];
      doc.wires[1].a = { board: 'o1', hole: 'CH3' };
      return doc;
    };
    const paste = async (set: object): Promise<CircuitDoc> => {
      let d = await open(scoped({ channels: 4 }));
      d.key('a', true);
      d.key('c', true);
      const doc = scoped(set);
      doc.parts = [];
      doc.wires = [];
      d = await open(doc);
      d.key('v', true);
      d.point('a10');
      d.click();
      return d.store.doc;
    };
    expect((await paste({})).wires.map((w) => w.color)).toEqual(['green']);
    expect((await paste({ channels: 4 })).wires.map((w) => w.a.hole)).toContain('CH3');
  });

  it('is what was copied last, in whichever tab', async () => {
    const a = await open(circuit());
    a.tools.select({ kind: 'part', id: 'r1' });
    a.key('c', true);
    a.key('Escape');
    const b = await open(circuit());
    b.tools.select({ kind: 'part', id: 'd1' });
    b.key('c', true);
    a.key('v', true);
    a.point('a20');
    a.click();
    expect(a.store.doc.parts.at(-1)!.def).toBe('led-red');
  });

  it.each([
    ['not even text that can be read', '{"what":"parts","do'],
    ['nothing', 'null'],
    ['something else', '[1,2,3]'],
    [
      'a circuit with a part nobody knows',
      JSON.stringify({
        what: 'parts',
        doc: {
          version: 1,
          boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }],
          parts: [{ id: 'p', def: 'flux', pins: [h('a1')] }],
          wires: [],
        },
      }),
    ],
    ['from a much newer version', JSON.stringify({ what: 'parts', doc: { version: 99, boards: 7, parts: 'x' } })],
  ])('pastes nothing if it’s damaged: %s', async (_, text) => {
    storage.setItem(KEY, text);
    const d = await open(createDoc());
    d.key('v', true);
    expect(d.said).toHaveLength(1);
    d.point('a10');
    d.click();
    expect(d.store.doc).toEqual(createDoc());
  });

  it('works as long as the page is open with storage blocked, or no room', async () => {
    const blocked = (): never => {
      throw new Error('blocked');
    };
    for (const s of [new FakeStorage(200), { getItem: blocked, setItem: blocked, removeItem: blocked }]) {
      vi.stubGlobal('localStorage', s);
      const d = await open(circuit());
      d.tools.select({ kind: 'part', id: 'r1' });
      d.key('c', true);
      d.key('Escape');
      expect(d.tools.canPaste).toBe(true);
      d.key('v', true);
      d.point('a20');
      d.click();
      expect(d.store.doc.parts).toHaveLength(4);
    }
  });

  it('never comes back as what was copied before, when there’s no room for it', async () => {
    let d = await open(circuit());
    d.tools.select({ kind: 'part', id: 'd1' });
    d.key('c', true);
    d.key('Escape');
    storage.quota = storage.used + 5;
    d.key('a', true);
    d.key('c', true);
    expect(storage.getItem(KEY)).toBeNull();
    d = await open(circuit());
    d.key('v', true);
    expect(d.said).toEqual(['Nothing copied']);
  });

  it('makes way for the circuit on the desk when the browser is full', async () => {
    storage.setItem('breadboard-sim/doc', JSON.stringify(circuit()));
    const d = await open();
    d.key('a', true);
    d.key('c', true);
    d.key('Escape');
    expect(storage.getItem(KEY)).not.toBeNull();
    storage.quota = 5000;
    storage.fill(0);
    d.store.update((doc) => void (doc.parts[0].value = 123456));
    d.store.hold(true);
    expect(storage.getItem('breadboard-sim/doc')).toContain('123456');
    expect(storage.getItem(KEY)).toBeNull();
    // This page still has it.
    expect(d.tools.canPaste).toBe(true);
    d.key('v', true);
    d.point('a20');
    d.click();
    expect(d.store.doc.parts).toHaveLength(6);
  });
});
