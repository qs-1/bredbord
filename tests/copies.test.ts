import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { FakeStorage } from './helpers/account';
import { desk, holesOf, useDesk } from './helpers/desk';

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });
/** A 14-pin chip with pin 1 in column `col`. */
const chip = (col: number): HoleRef[] =>
  Array.from({ length: 14 }, (_, i) => h(i < 7 ? `f${col + i}` : `e${col + 6 - (i - 7)}`));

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

describe('one copy', () => {
  it('goes down as it always has, and leaves nothing about copies behind', () => {
    const d = desk(light());
    d.key('a', true);
    d.key('c', true);
    expect(d.tools.puttingCopies).toBe(true);
    expect(d.tools.copying.grid).toMatchObject({ along: 1, down: 1 });
    d.point('d20');
    expect(d.tools.task).toBe('Click where the copy goes');
    d.click();
    expect(pasted(d, 2)[0]).toBe('d20 d21');
    d.key('Escape');
    expect(d.tools.puttingCopies).toBe(false);
    // A part from the panel isn't a copy of anything.
    d.tools.startPlacing((d.tools as unknown as { fit: { partDef(id: string): never } }).fit.partDef('d1'));
    expect(d.tools.puttingCopies).toBe(false);
  });
});

describe('a row of copies', () => {
  it('puts down eight LEDs with their resistors, as near as they go, each in the next hole of the rail', () => {
    const d = desk(light());
    d.key('a', true);
    d.key('c', true);
    // Two columns wide, they can't stand nearer than that.
    expect(d.tools.copying.grid.apart).toBe(2);
    d.tools.setCopies('along', 8);
    d.point('d10');
    expect(d.tools.notice).toBe('');
    d.click();
    const now = d.store.doc.parts.slice(2);
    expect(now).toHaveLength(16);
    expect(now.filter((p) => p.def === 'led-red').map((p) => p.pins[0].hole)).toEqual(
      Array.from({ length: 8 }, (_, i) => `d${10 + 2 * i}`),
    );
    const rail = now.filter((p) => p.def === 'resistor').map((p) => p.pins[1].hole);
    expect(rail.every((r) => r.startsWith('T-'))).toBe(true);
    const at = rail.map((r) => Number(r.slice(2)));
    expect(at).toEqual([...new Set(at)].sort((a, b) => a - b));
    // All selected, and one step back takes them all off.
    expect(d.tools.selectionCount).toBe(16);
    d.key('z', true);
    expect(d.store.doc.parts).toHaveLength(2);
  });

  it('puts resistors one column apart', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a3'), h('e3')], value: 1000 });
    const d = desk(doc);
    d.key('a', true);
    d.key('c', true);
    d.tools.setCopies('along', 8);
    expect(d.tools.copying.grid.apart).toBe(1);
    d.point('a10');
    d.click();
    expect(pasted(d, 1)).toEqual(Array.from({ length: 8 }, (_, i) => `a${10 + i} e${10 + i}`));
    expect(d.store.doc.parts.at(-1)!.value).toBe(1000);
  });

  it('gives each leg a hole of its own with both of them in one rail', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'c1', def: 'cap-ceramic', pins: [h('B-2'), h('B-3')] });
    const d = desk(doc);
    d.key('a', true);
    d.key('c', true);
    d.tools.setCopies('along', 3);
    d.point('B-7');
    expect(d.tools.notice).toBe('');
    d.click();
    const holes = pasted(d, 1).flatMap((p) => p.split(' '));
    expect(holes).toHaveLength(6);
    expect(new Set(holes).size).toBe(6);
  });

  it('puts a row of chips side by side, across the channel', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'u1', def: '74LS00', pins: chip(1) });
    doc.nextId = 5;
    const d = desk(doc);
    d.tools.select({ kind: 'part', id: 'u1' });
    d.key('c', true);
    expect(d.tools.puttingCopies).toBe(true);
    d.tools.setCopies('along', 4);
    d.point('e14');
    d.click();
    const cols = d.store.doc.parts.slice(1).map((p) => Number(p.pins[0].hole.slice(1)));
    expect(cols).toHaveLength(4);
    const apart = d.tools.copying.grid.apart;
    expect(apart).toBeGreaterThanOrEqual(7);
    expect(cols.map((c) => c - cols[0])).toEqual([0, 1, 2, 3].map((i) => i * apart));
    for (const p of d.store.doc.parts) expect(p.pins[0].hole[0]).toBe('f');
    expect(d.tools.mode).toBe('select');
    expect(d.tools.selectionCount).toBe(4);
  });
});

describe('with a finger', () => {
  it('goes down where it’s tapped, as one does', () => {
    const d = desk(light());
    d.key('a', true);
    d.tools.copy();
    d.point('d30');
    d.leave();
    d.tools.paste();
    d.tools.setCopies('along', 3);
    // Lifted, it leaves them where they'd fit: a tap says where they go.
    d.tap();
    expect(
      d.store.doc.parts
        .slice(2)
        .filter((p) => p.def === 'led-red')
        .map((p) => p.pins[0].hole),
    ).toEqual(['d30', 'd32', 'd34']);
  });
});

describe('a grid of copies', () => {
  it('goes down the board as well as along it', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a3'), h('a7')], value: 220 });
    const d = desk(doc);
    d.key('a', true);
    d.key('c', true);
    d.tools.setCopies('along', 3);
    d.tools.setCopies('down', 4);
    const { apart, downApart } = d.tools.copying.grid;
    expect(downApart).toBeLessThan(3);
    d.point('a10');
    d.click();
    const now = d.store.doc.parts.slice(1);
    expect(now).toHaveLength(12);
    expect(new Set(now.map((p) => p.pins[0].hole[0])).size).toBe(4);
    expect(now[1].pins[0].hole).toBe(`a${10 + apart}`);
  });
});

describe('copies that don’t fit', () => {
  it('are counted and explained, and nothing goes down', () => {
    const d = desk(light());
    d.key('a', true);
    d.key('c', true);
    d.tools.setCopies('along', 4);
    d.point('d60');
    expect(d.tools.notice).toMatch(/^3 of 4 copies don’t fit\. Part of it would miss the board there/);
    d.click();
    expect(d.store.doc.parts).toHaveLength(2);
    expect(d.said.at(-1)).toMatch(/^Nothing put down\. 3 of 4 copies don’t fit/);
    // Still on the pointer, to put somewhere better.
    expect(d.tools.puttingCopies).toBe(true);
    d.point('d30');
    d.click();
    expect(d.store.doc.parts).toHaveLength(10);
  });

  it('are the ones on top of something already there, or of each other', () => {
    const doc = light();
    doc.wires.push({ id: 'w9', a: h('d24'), b: h('j24'), color: 'blue' });
    const d = desk(doc);
    d.tools.pick([{ kind: 'part', id: 'd1' }]);
    d.key('c', true);
    d.tools.setCopies('along', 5);
    d.tools.setCopies('apart', 2);
    d.point('d20');
    expect(d.tools.notice).toMatch(/^1 of 5 copies doesn’t fit\. That hole already has a lead in it/);
    d.tools.setCopies('apart', 1);
    expect(d.tools.notice).toContain('each other’s way');
  });
});

describe('the numbers', () => {
  it('stop where they’d make too many, whatever’s typed', () => {
    const d = desk(light());
    d.key('a', true);
    d.key('c', true);
    d.tools.setCopies('along', 1e9);
    d.tools.setCopies('down', 1e9);
    const { along, down } = d.tools.copying.grid;
    expect(along).toBe(64);
    expect(along * down * 2).toBeLessThanOrEqual(300);
    d.tools.setCopies('along', -5);
    expect(d.tools.copying.grid.along).toBe(1);
    d.tools.setCopies('along', NaN);
    expect(d.tools.copying.grid.along).toBe(1);
  });

  it('are remembered for the next thing pasted, but how far apart only if it can stand so near', () => {
    const doc = createDoc();
    doc.parts.push(
      { id: 'r1', def: 'resistor', pins: [h('a3'), h('e3')], value: 1000 },
      { id: 'u1', def: '74LS00', pins: chip(10) },
    );
    const d = desk(doc);
    d.tools.select({ kind: 'part', id: 'r1' });
    d.key('c', true);
    d.tools.setCopies('along', 3);
    d.tools.setCopies('apart', 2);
    d.key('Escape');
    d.key('v', true);
    expect(d.tools.copying.grid).toMatchObject({ along: 3, apart: 2 });
    d.key('Escape');
    d.tools.select({ kind: 'part', id: 'u1' });
    d.key('c', true);
    expect(d.tools.copying.grid.along).toBe(3);
    expect(d.tools.copying.grid.apart).toBeGreaterThanOrEqual(7);
  });

  it('stop at the most wires a circuit can hold', () => {
    const doc = createDoc();
    doc.wires.push({ id: 'w1', a: h('a3'), b: h('e3'), color: 'red' });
    const d = desk(doc);
    d.tools.select({ kind: 'wire', id: 'w1' });
    d.key('c', true);
    d.tools.setCopies('along', 2);
    d.point('a10');
    expect(d.tools.notice).toBe('');
    // As if they were there: drawing so many would take a while.
    const full = (n: number): void => void (d.store.doc.wires = Array.from({ length: n }, () => doc.wires[0]));
    full(19_999);
    d.click();
    expect(d.said.at(-1)).toBe('That would make 20,001 wires, and a circuit can have 20,000 at most');
    expect(d.store.doc.wires).toHaveLength(19_999);
    d.tools.setCopies('along', 1);
    full(20_000);
    d.said.length = 0;
    d.click();
    expect(d.said).toEqual(['That would make 20,001 wires, and a circuit can have 20,000 at most']);
    expect(d.store.doc.wires).toHaveLength(20_000);
  });

  it('go up and down with ] and [', () => {
    const d = desk(light());
    d.key(']');
    d.key('a', true);
    d.key('c', true);
    d.key(']');
    d.key(']');
    d.key('[');
    expect(d.tools.copying.grid.along).toBe(2);
  });

  it('can be seen at work with the pointer on the card: the copies wait where they fit', () => {
    const d = desk(light());
    d.key('a', true);
    d.key('c', true);
    d.leave();
    const { copying } = d.tools;
    d.tools.setCopies('along', 8);
    const there = copying.beside()!;
    expect(there.copies.says).toBe('');
    expect(there.copies.targets).toHaveLength(8);
    // Right beside what was copied, in its own rows.
    const [first] = there.copies.targets;
    expect(first.parts[0][0].hole).toMatch(/^d[5-9]$/);
  });
});
