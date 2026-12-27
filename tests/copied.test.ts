import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { FakeStorage } from './helpers/account';
import { holesOf, useDesk } from './helpers/desk';

const KEY = 'bredbord/copied';
const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });
const ELSEWHERE =
  'Nothing to paste. What was copied last is only in the tab it was copied in, till that’s reloaded or closed';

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
    expect(storage.getItem(KEY)).not.toContain('led-red');
    d = await open(circuit());
    d.key('v', true);
    expect(d.said).toEqual([ELSEWHERE]);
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
    expect(storage.getItem(KEY)).not.toContain('resistor');
    // This page still has it.
    expect(d.tools.canPaste).toBe(true);
    d.key('v', true);
    d.point('a20');
    d.click();
    expect(d.store.doc.parts).toHaveLength(6);
  });
});

describe('what’s copied in a browser with no room for it', () => {
  /** What a paste puts down, or what's said when it doesn't. */
  const pasted = (d: Awaited<ReturnType<typeof open>>, at = 'a20'): string | undefined => {
    const before = d.store.doc.parts.length;
    d.said.length = 0;
    d.key('v', true);
    d.point(at);
    d.click();
    d.key('Escape');
    return d.store.doc.parts.length > before ? d.store.doc.parts.at(-1)!.def : d.said[0];
  };

  it('isn’t taken in another tab for what that one copied before', async () => {
    const other = await open(circuit());
    other.tools.select({ kind: 'part', id: 'd1' });
    other.key('c', true);
    other.key('Escape');
    const d = await open(circuit());
    storage.quota = storage.used + 5;
    d.key('a', true);
    d.key('x', true);
    expect(d.said.at(-1)).toContain('kept only until Bredbord is closed');
    expect(pasted(other)).toBe(ELSEWHERE);
    expect(pasted(other)).toBe(ELSEWHERE);
    // The tab it was cut in still has it.
    d.key('v', true);
    d.point('a10');
    d.click();
    expect(d.store.doc.parts).toHaveLength(3);
    // And what's copied next is everybody's again.
    storage.quota = Infinity;
    d.tools.select({ kind: 'part', id: d.store.doc.parts[0].id });
    d.key('c', true);
    d.key('Escape');
    expect(pasted(other)).toBe('resistor');
  });

  it('isn’t once it has made way for a circuit either, and the mark makes way too if it has to', async () => {
    const other = await open(circuit());
    other.tools.select({ kind: 'part', id: 'd1' });
    other.key('c', true);
    other.key('Escape');
    const d = await open(circuit());
    d.tools.select({ kind: 'part', id: 'r1' });
    d.key('c', true);
    d.key('Escape');
    const { dropCopied } = await import('../src/app/copied');
    expect(dropCopied()).toBe(true);
    expect(pasted(other)).toBe(ELSEWHERE);
    expect(pasted(d)).toBe('resistor');
    expect(dropCopied()).toBe(true);
    expect(storage.getItem(KEY)).toBeNull();
    expect(dropCopied()).toBe(false);
    expect(pasted(d, 'a50')).toBe('resistor');
  });

  it('isn’t when it was copied by an older version, which didn’t say which copy it was', async () => {
    const other = await open(circuit());
    other.tools.select({ kind: 'part', id: 'd1' });
    other.key('c', true);
    other.key('Escape');
    let d = await open(circuit());
    d.tools.select({ kind: 'part', id: 'r1' });
    d.key('c', true);
    const { id: _, ...old } = JSON.parse(storage.getItem(KEY)!) as Record<string, unknown>;
    storage.setItem(KEY, JSON.stringify(old));
    d = await open(circuit());
    const { dropCopied } = await import('../src/app/copied');
    expect(dropCopied()).toBe(true);
    expect(pasted(other)).toBe(ELSEWHERE);
    expect(pasted(d)).toBe('resistor');
  });
});

describe('duplicating', () => {
  it.each([
    ['a part', ['part d1'], 'c20', [1, 0, 0]],
    ['a chip', ['part u1'], 'e50', [1, 0, 0]],
    ['a wire', ['wire w1'], 'b20', [0, 1, 0]],
    ['several things', ['part d1', 'wire w1'], 'c24', [1, 1, 0]],
    ['a board', ['board b1'], null, [2, 1, 1]],
  ])('%s leaves what was cut to paste', async (_, what, at, more) => {
    const d = await open(circuit());
    d.tools.select({ kind: 'part', id: 'r1' });
    d.key('x', true);
    const kept = storage.getItem(KEY);
    const count = (): number[] => [d.store.doc.parts, d.store.doc.wires, d.store.doc.boards].map((all) => all.length);
    const before = count();
    d.tools.pick(what.map((w) => ({ kind: w.split(' ')[0] as 'part' | 'wire' | 'board', id: w.split(' ')[1] })));
    d.key('d', true);
    if (at) {
      d.point(at);
      d.click();
    }
    expect(count()).toEqual(before.map((n, i) => n + more[i]));
    expect(storage.getItem(KEY)).toBe(kept);
    d.key('Escape');
    d.key('v', true);
    d.point('a58');
    d.click();
    expect(d.store.doc.parts.at(-1)).toMatchObject({ def: 'resistor', value: 470 });
    expect(holesOf(d.store.doc.parts.at(-1)!)).toBe('a58 a62');
  });

  it('doesn’t make for something to paste', async () => {
    const d = await open(circuit());
    d.tools.select({ kind: 'part', id: 'd1' });
    d.tools.duplicate();
    expect(d.tools.canPaste).toBe(false);
  });
});

describe('more notes than a circuit can have', () => {
  const noted = (n: number): CircuitDoc => {
    const doc = circuit();
    doc.notes = Array.from({ length: n }, (_, i) => ({ id: `n${100 + i}`, at: h(`j${i + 1}`), text: `Note ${i}` }));
    doc.nextId = 200;
    return doc;
  };
  const TOO_MANY = 'That would make 120 notes, and a circuit can have 100 at most';

  it('aren’t pasted with a board, or added from a file', async () => {
    const d = await open(noted(60));
    const before = JSON.stringify(d.store.doc);
    d.tools.select({ kind: 'board', id: 'b1' });
    d.key('c', true);
    d.key('v', true);
    expect(d.said.at(-1)).toBe(TOO_MANY);
    d.said.length = 0;
    d.tools.duplicate();
    expect(d.said).toEqual([TOO_MANY]);
    d.said.length = 0;
    expect(d.tools.addCircuit(noted(60), 'right')).toBe(false);
    expect(d.said).toEqual([TOO_MANY]);
    expect(JSON.stringify(d.store.doc)).toBe(before);
    expect(d.store.canUndo).toBe(false);
  });

  it('are as many as fit, and the circuit opens whole again', async () => {
    const d = await open(noted(60));
    expect(d.tools.addCircuit(noted(40), 'right')).toBe(true);
    expect(d.said).toEqual([]);
    const read = readDoc(JSON.parse(JSON.stringify(d.store.doc)));
    expect(read).toMatchObject({ whole: true, notes: [] });
    expect('doc' in read && read.doc.notes).toHaveLength(100);
  });
});

describe('what’s copied making way on a page with no desk', () => {
  const SAYS = 'The browser is full. What you copied on the desk had to make room for a circuit';
  let said: string[];

  /** A page of the website opened anew. */
  async function page() {
    vi.resetModules();
    const { tellOfCopied } = await import('../src/app/copied-gone');
    tellOfCopied((text) => void said.push(text));
    return import('../src/app/copied');
  }

  beforeEach(async () => {
    said = [];
    vi.stubGlobal('sessionStorage', new FakeStorage());
    const d = await open(circuit());
    d.tools.select({ kind: 'part', id: 'r1' });
    d.key('x', true);
    vi.useFakeTimers();
  });
  afterEach(() => void vi.useRealTimers());

  it('is said, after the message about what it made way for', async () => {
    const { dropCopied } = await page();
    expect(dropCopied()).toBe(true);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(5000);
    expect(said).toEqual([SAYS]);
    // The mark says nothing new when it goes too.
    expect(dropCopied()).toBe(true);
    vi.advanceTimersByTime(5000);
    await page();
    expect(said).toEqual([SAYS]);
  });

  it('is said on the next page when this one is left at once', async () => {
    const { dropCopied } = await page();
    dropCopied();
    vi.clearAllTimers();
    await page();
    expect(said).toEqual([SAYS]);
    await page();
    expect(said).toEqual([SAYS]);
  });
});

// On a phone each circuit gets a page of its own, with no storage: what's copied is handed to the app, which hands it to
// the next page.
describe('what’s copied in the phone app', () => {
  let kept: string | null;

  /** The desk's page for a circuit, in an app that keeps what's copied. */
  async function inApp(doc: CircuitDoc) {
    const d = await open(doc);
    d.tools.touching = true;
    const { copiedOutside } = await import('../src/app/copied');
    copiedOutside(kept, (text) => (kept = text));
    return d;
  }
  const putDown = (d: Awaited<ReturnType<typeof open>>): void => {
    d.tools.touching = false;
    d.tools.paste();
    d.point('a20');
    d.click();
  };

  beforeEach(() => {
    kept = null;
    const none = (): never => {
      throw new TypeError('localStorage is null');
    };
    vi.stubGlobal('localStorage', { getItem: none, setItem: none, removeItem: none });
  });

  it('is there on the next circuit', async () => {
    let d = await inApp(circuit());
    expect(d.tools.canPaste).toBe(false);
    d.tools.select({ kind: 'part', id: 'r1' });
    d.tools.cut();
    // It outlives the page, so nothing's said of how long it's kept.
    expect(d.said.at(-1)).toBe('Cut. Paste, in the menu, puts it down');
    d = await inApp(createDoc());
    expect(d.tools.canPaste).toBe(true);
    putDown(d);
    expect(d.store.doc.parts).toHaveLength(1);
    expect(d.store.doc.parts[0]).toMatchObject({ def: 'resistor', value: 470 });
    // The last one copied, not the one the app had when the page was opened.
    d = await inApp(circuit());
    d.tools.select({ kind: 'part', id: 'd1' });
    d.tools.cut();
    putDown(d);
    expect(d.store.doc.parts.at(-1)!.def).toBe('led-red');
  });

  it('says how long it’s kept in an app that doesn’t keep it', async () => {
    const d = await open(circuit());
    d.tools.touching = true;
    d.tools.select({ kind: 'part', id: 'r1' });
    d.tools.cut();
    expect(d.said.at(-1)).toContain('kept only until');
  });

  it.each([
    ['damaged', '{"what":"parts","do', 'Nothing copied'],
    ['newer', '{"id":"a","what":"parts","doc":{"version":99}}', 'It was copied in a newer version'],
  ])('is read as on the site when it’s %s', async (_, text, says) => {
    kept = text;
    const d = await inApp(createDoc());
    d.tools.paste();
    expect(d.said.at(-1)).toContain(says);
    expect(d.store.doc).toEqual(createDoc());
  });

  it('is what the browser has on the phone site, but for what the browser had no room for', async () => {
    storage = new FakeStorage();
    vi.stubGlobal('localStorage', storage);
    let d = await inApp(circuit());
    d.tools.select({ kind: 'part', id: 'd1' });
    d.tools.cut();
    // Copied later, on the website in another tab.
    const site = await open(circuit());
    site.tools.select({ kind: 'part', id: 'r1' });
    site.key('c', true);
    d = await inApp(createDoc());
    putDown(d);
    expect(d.store.doc.parts[0].def).toBe('resistor');

    storage.quota = storage.used;
    d = await inApp(circuit());
    d.key('a', true);
    d.tools.cut();
    expect(storage.getItem(KEY)).not.toContain('resistor');
    d = await inApp(createDoc());
    putDown(d);
    expect(d.store.doc.parts).toHaveLength(3);
  });
});
