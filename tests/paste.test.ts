import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { FakeStorage } from './helpers/account';
import { desk, holesOf, useDesk } from './helpers/desk';

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });

/** An LED with its resistor to the rail, and a wire on to the row it's driven from. */
function light(): CircuitDoc {
  const doc = createDoc();
  doc.parts.push(
    { id: 'd1', def: 'led-red', pins: [h('d3'), h('d4')] },
    { id: 'r1', def: 'resistor', pins: [h('a3'), h('T-2')], value: 470 },
  );
  doc.nextId = 10;
  return doc;
}

beforeEach(() => {
  useDesk();
  vi.stubGlobal('localStorage', new FakeStorage());
});

const pasted = (d: ReturnType<typeof desk>, was: number): string[] => d.store.doc.parts.slice(was).map(holesOf);

describe('a copy', () => {
  it('goes down where it’s clicked', () => {
    const d = desk(light());
    d.key('a', true);
    d.key('c', true);
    d.point('d20');
    expect(d.tools.task).toBe('Click where the copy goes');
    d.click();
    expect(pasted(d, 2)[0]).toBe('d20 d21');
  });
});

describe('a copy with leads in the power rails', () => {
  const powered = (): CircuitDoc => {
    const doc = createDoc();
    doc.parts.push({ id: 'd1', def: 'led-red', pins: [h('c3'), h('c4')] });
    doc.wires.push(
      { id: 'w1', a: h('a3'), b: h('T+2'), color: 'red' },
      { id: 'w2', a: h('a4'), b: h('T-3'), color: 'black' },
    );
    doc.nextId = 10;
    return doc;
  };

  it('keeps + in + and − in − in another row of the board', () => {
    const d = desk(powered());
    d.key('a', true);
    d.key('c', true);
    for (const row of ['d', 'e']) {
      d.point(`${row}20`);
      expect(d.tools.notice, row).toBe('');
      d.click();
      const [red, black] = d.store.doc.wires.slice(-2);
      expect(red.b.hole).toMatch(/^T\+/);
      expect(black.b.hole).toMatch(/^T-/);
      d.key('z', true);
      d.key('a', true);
      d.key('c', true);
    }
  });

  it('goes where it’s pointed when that’s a rail', () => {
    const doc = createDoc();
    doc.wires.push({ id: 'w1', a: h('T+2'), b: h('T+8'), color: 'red' });
    doc.nextId = 10;
    const d = desk(doc);
    d.key('a', true);
    d.key('c', true);
    d.point('T-12');
    d.click();
    expect(d.store.doc.wires[1].a.hole).toBe('T-12');
    expect(d.store.doc.wires[1].b.hole).toBe('T-18');
  });

  it('has them bent to the hole beside a gap, wherever along the board it goes', () => {
    const d = desk(powered());
    d.key('a', true);
    d.key('c', true);
    for (let col = 10; col < 22; col++) {
      d.point(`c${col}`);
      expect(d.tools.notice, `column ${col}`).toBe('');
    }
    for (let col = 10; col < 16; col++) {
      d.point(`c${col}`);
      d.click();
      const [red, black] = d.store.doc.wires.slice(-2);
      expect([red.a.hole, black.a.hole]).toEqual([`a${col}`, `a${col + 1}`]);
      expect(red.b.hole).toMatch(/^T\+/);
      expect(black.b.hole).toMatch(/^T-/);
      d.key('z', true);
      d.key('Escape');
      d.key('a', true);
      d.key('c', true);
    }
  });
});

describe('a circuit that’s full', () => {
  it('takes no more wires than it can hold', () => {
    const doc = createDoc();
    doc.wires.push({ id: 'w1', a: h('a3'), b: h('e3'), color: 'red' });
    const d = desk(doc);
    d.tools.select({ kind: 'wire', id: 'w1' });
    d.key('c', true);
    d.point('a10');
    expect(d.tools.notice).toBe('');
    // As if they were there: drawing so many would take a while.
    d.store.doc.wires = Array.from({ length: 20_000 }, () => doc.wires[0]);
    d.said.length = 0;
    d.click();
    expect(d.said).toEqual(['That would make 20,001 wires, and a circuit can have 20,000 at most']);
    expect(d.store.doc.wires).toHaveLength(20_000);
  });
});
