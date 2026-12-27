import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import type { Problem } from '../src/engine/sim/simulator';
import { deskLines, shownLines } from '../src/shared/on-desk';
import { allRefs, generatorRef, meterRef, partRef, scopeRef, supplyRef, wireRef } from '../src/ui/refs';
import { FakeStorage } from './helpers/account';
import { desk, useDesk } from './helpers/desk';

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });

function circuit(): CircuitDoc {
  const doc = createDoc();
  doc.boards.push({ id: 'b2', type: 'mini', x: 0, z: 120 });
  for (let i = 1; i <= 12; i++)
    doc.parts.push({ id: `r${i}`, def: 'resistor', pins: [h(`a${i}`), h(`e${i}`)], value: i === 12 ? 4700 : 220 });
  doc.parts.push(
    {
      id: 'u1',
      def: 'NE555',
      pins: [0, 1, 2, 3].map((i) => h(`f${30 + i}`)).concat([3, 2, 1, 0].map((i) => h(`e${30 + i}`))),
    },
    { id: 'd1', def: 'led-blue', pins: [h('a20'), h('a21')] },
    { id: 'c1', def: 'cap-ceramic', pins: [h('a23'), h('a25')], value: 1e-7 },
  );
  for (let i = 1; i <= 5; i++) doc.wires.push({ id: `w${i}`, a: h(`g${i}`), b: h(`j${i + 10}`), color: 'blue' });
  doc.supplies = [{ id: 's1', x: -200, z: 0, volts: 5, limit: 1 }];
  doc.meters = [{ id: 'm1', x: 0, z: 200, mode: 'dcv' }];
  doc.nextId = 50;
  return doc;
}

const find = (doc: CircuitDoc, query: string, problems: Problem[] = []) =>
  shownLines(doc, deskLines(doc), query, problems).map((l) => l.ref || l.name);

describe('what’s on the desk, as a list', () => {
  it('says what a bigger resistor is made for once, in its name', () => {
    const doc = createDoc();
    doc.parts.push(
      { id: 'r1', def: 'resistor', pins: [h('a1'), h('a6')], value: 220 },
      { id: 'r2', def: 'resistor-1w', pins: [h('a10'), h('a16')], value: 100 },
    );
    const said = deskLines(doc).slice(0, 2);
    expect(said.map((l) => `${l.name}: ${l.value}`)).toEqual(['Resistor: 220 Ω', '1 W resistor: 100 Ω']);
  });

  it('has every part by its name on the schematic, in the order of its number, then the rest', () => {
    const doc = circuit();
    const lines = deskLines(doc);
    expect(lines.map((l) => l.ref || l.name)).toEqual([
      'C1',
      'D1',
      ...Array.from({ length: 12 }, (_, i) => `R${i + 1}`),
      'U1',
      'M1',
      'PS1',
      'Full breadboard 1',
      'Mini breadboard 2',
      'All wires',
    ]);
    const line = (ref: string) => lines.find((l) => l.ref === ref);
    expect(line('R12')).toMatchObject({ name: 'Resistor', value: '4.7 kΩ' });
    expect(line('C1')).toMatchObject({ name: 'Ceramic capacitor', value: '0.1 µF' });
    expect(line('D1')).toMatchObject({ name: 'Blue LED', value: '' });
    expect(lines.at(-1)).toMatchObject({ kind: 'wires', value: '5' });
  });

  it('gives each thing the name it has everywhere else', () => {
    const doc = circuit();
    doc.scopes = [{ id: 'o1', x: 0, z: -200, timebase: 0.1, voltsPerDiv: 2 } as never];
    doc.generators = [{ id: 'g1', x: 200, z: 0, wave: 'sine', hz: 1000, volts: 1, offset: 0 } as never];
    doc.parts.push({ id: 'ps', def: 'power', pins: [h('T+1'), h('T-1'), h('B+1'), h('B-1')] });
    const refs = allRefs(doc);
    for (const p of doc.parts) expect(refs.get(p.id)).toBe(partRef(doc, p.id));
    for (const w of doc.wires) expect(refs.get(w.id)).toBe(wireRef(doc, w.id));
    expect(refs.get('s1')).toBe(supplyRef(doc, 's1'));
    expect(refs.get('m1')).toBe(meterRef(doc, 'm1'));
    expect(refs.get('o1')).toBe(scopeRef(doc, 'o1'));
    expect(refs.get('g1')).toBe(generatorRef(doc, 'g1'));
  });

  it('is searched by name, value, what it does, and R1 before R10', () => {
    const doc = circuit();
    expect(find(doc, 'r1')).toEqual(['R1', 'R10', 'R11', 'R12']);
    expect(find(doc, '4.7k')).toEqual(['R12']);
    expect(find(doc, 'led')).toEqual(['D1']);
    expect(find(doc, '555')).toEqual(['U1']);
    expect(find(doc, 'timer')).toEqual(['U1']);
    // Nothing near enough: the nearest thing isn't what was looked for.
    expect(find(doc, '10k resistor')).toEqual([]);
    expect(find(doc, 'W3')).toEqual(['W3']);
    expect(find(doc, 'wire')).toEqual(['All wires']);
  });

  it('says what’s wrong with a part on its line, and gives a wire with a problem one of its own', () => {
    const doc = circuit();
    const problems = [
      { partId: 'd1', message: 'Too much current: it would burn out' },
      { wireId: 'w4', message: 'It joins + and −' },
      { message: 'Nothing is connected' },
    ] as Problem[];
    const lines = shownLines(doc, deskLines(doc), '', problems);
    expect(lines.filter((l) => l.problems.length).map((l) => [l.ref, l.problems])).toEqual([
      ['D1', ['Too much current: it would burn out']],
      ['W4', ['It joins + and −']],
    ]);
    expect(find(doc, '', problems).slice(-2)).toEqual(['All wires', 'W4']);
  });

  it('is quick with a big circuit', () => {
    const doc = createDoc();
    for (let i = 0; i < 1000; i++) doc.parts.push({ id: `p${i}`, def: 'resistor', pins: [h('a1'), h('a5')], value: i });
    for (let i = 0; i < 2000; i++) doc.wires.push({ id: `w${i}`, a: h('a1'), b: h('a5'), color: 'red' });
    const problems = Array.from({ length: 50 }, (_, i) => ({ wireId: `w${i}`, message: 'x' })) as Problem[];
    const t = performance.now();
    for (let i = 0; i < 5; i++) shownLines(doc, deskLines(doc), '', problems);
    // A part's name on its own is worked out from all of them: asked for one by one, this took seconds.
    expect((performance.now() - t) / 5).toBeLessThan(150);
  });
});

describe('picked from the list', () => {
  beforeEach(() => {
    useDesk();
    vi.stubGlobal('localStorage', new FakeStorage());
  });

  it('is selected, and gone to only if it’s out of sight', () => {
    const d = desk(circuit());
    d.tools.pick([{ kind: 'part', id: 'u1' }]);
    expect(d.tools.selection).toEqual({ kind: 'part', id: 'u1' });
    expect(d.seen.centred).toBeNull();
    d.store.update((doc) => void (doc.boards[0].x = 900));
    d.tools.pick([{ kind: 'part', id: 'u1' }]);
    expect(d.seen.centred!.x).toBeGreaterThan(800);
  });

  it('joins what’s selected already with Ctrl or Shift, and leaves it again', () => {
    const d = desk(circuit());
    d.tools.pick([{ kind: 'part', id: 'r1' }]);
    d.tools.pick([{ kind: 'part', id: 'r2' }], true);
    expect(d.tools.selected.map((s) => s.id)).toEqual(['r1', 'r2']);
    d.tools.pick([{ kind: 'part', id: 'r1' }], true);
    expect(d.tools.selected.map((s) => s.id)).toEqual(['r2']);
    // All the wires at once.
    d.tools.pick(d.store.doc.wires.map((w) => ({ kind: 'wire', id: w.id })));
    expect(d.tools.selectionCount).toBe(5);
  });

  it('is lit on the desk while it’s pointed at, and not after', () => {
    const d = desk(circuit());
    const { highlights } = d.tools as unknown as { highlights: { setBoxes(...a: unknown[]): void } };
    const boxes = vi.spyOn(highlights, 'setBoxes');
    d.tools.point([{ kind: 'part', id: 'u1' }]);
    expect(boxes.mock.lastCall![1]).toBe('u1');
    d.tools.point([]);
    expect(boxes.mock.lastCall![1]).toBe('');
    const wires = vi.spyOn(d.sync.wires, 'setSelected');
    d.tools.point(d.store.doc.wires.map((w) => ({ kind: 'wire', id: w.id })));
    expect(wires.mock.lastCall![0]).toHaveLength(5);
  });
});
