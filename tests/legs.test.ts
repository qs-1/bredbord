// A resistor or a diode set down where there's no hole just as far off as its legs are apart: they're wire, and bend.

import { describe, expect, it } from 'vitest';
import type { Placement } from '../src/app/tools/placement';
import { createDoc, type BoardDoc } from '../src/engine/circuit';
import { PARTS } from '../src/engine/parts';
import { desk, holesOf, useDesk } from './helpers/desk';

useDesk();

/** Set down with its first leg in `hole`, turned `turns` quarters. */
function put(id: string, hole: string, turns: number, type: BoardDoc['type'] = 'bb400') {
  const doc = createDoc();
  doc.boards = [{ id: 'b1', type, x: 0, z: 0 }];
  const d = desk(doc);
  d.tools.startPlacing(PARTS[id]);
  d.point(hole);
  for (let i = 0; i < turns; i++) d.key('r');
  d.click();
  return { part: d.store.doc.parts[0]?.pins.map((p) => p.hole) as Placement['pins'][number]['hole'][], said: d.said };
}

describe('the other leg of a resistor or a diode', () => {
  it('bends to the row next to a power rail, from either rail and either side', () => {
    expect(put('resistor', 'T+10', 1).part).toEqual(['T+10', 'a11']);
    expect(put('1N4148', 'T+10', 1).part).toEqual(['T+10', 'a11']);
    expect(put('resistor', 'B-10', 3).part).toEqual(['B-10', 'j11']);
    expect(put('resistor', 'T+10', 1, 'bb830').part[1]).toMatch(/^a1[23]$/);
  });

  /** The same resistor in `holes`, turned so many times. */
  const turned = (holes: string, times: number, type: BoardDoc['type'] = 'bb400') => {
    const d = desk(createDoc());
    d.store.update((doc) => {
      doc.boards = [{ id: 'b1', type, x: 0, z: 0 }];
      doc.parts = [{ id: 'r1', def: 'resistor', pins: holes.split(' ').map((hole) => ({ board: 'b1', hole })) }];
    });
    d.tools.select({ kind: 'part', id: 'r1' });
    const been: string[] = [];
    for (let i = 0; i < times; i++) {
      d.tools.rotate();
      been.push(holesOf(d.store.doc.parts[0])!);
    }
    return been;
  };

  it('bends from a rail to the rows when it’s turned after it was put down, and goes on round', () => {
    expect(turned('T+10 T+13', 1)).toEqual(['T+10 a11']);
    // There's nothing above, so it goes on to the next side.
    const round = turned('T+10 T+13', 6);
    expect(round.every((holes) => /^T\+10 (a\d+|T\+\d+)$/.test(holes))).toBe(true);
    expect(new Set(round).size).toBe(3);
    expect(turned('B-10 B-13', 1)[0]).toMatch(/^B-10 (j|B-)/);
  });

  it('turns about its first leg in the rows as before', () => {
    expect(turned('b11 b14', 1)).toEqual(['b11 e11']);
    expect(turned('a11 a14', 4)).toEqual(['a11 d11', 'a11 a8', 'a11 T-10', 'a11 a14']);
    // Over the channel, or up to a rail, where there's no hole three along.
    const round = turned('c11 c14', 4);
    expect(round[0]).toBe('c11 f11');
    expect(round[1]).toMatch(/^c11 c\d+$/);
    expect(round[2]).toMatch(/^c11 T-/);
  });

  it('never joins + to − by itself', () => {
    for (let n = 1; n <= 25; n++)
      for (const turns of [0, 1, 2, 3]) {
        const { part } = put('resistor', `T+${n}`, turns);
        if (part) expect(part[1], `T+${n}, ${turns}`).not.toMatch(/^T-/);
      }
  });

  it('goes straight where there is a hole', () => {
    expect(put('resistor', 'c11', 0).part).toEqual(['c11', 'c14']);
    expect(put('resistor', 'a11', 1).part).toEqual(['a11', 'd11']);
  });

  it('is where it’s let go, dragged there from the first', () => {
    const dragged = (id: string, e: object = {}): (string | undefined)[] => {
      const d = desk(createDoc());
      d.store.update((doc) => void (doc.boards = [{ id: 'b1', type: 'bb400', x: 0, z: 0 }]));
      d.tools.startPlacing(PARTS[id]);
      d.drag('c5', 'h19', e);
      return d.store.doc.parts.map(holesOf);
    };
    for (const id of ['resistor', '1N4148', 'led-red', 'cap-electrolytic']) expect(dragged(id), id).toEqual(['c5 h19']);
    // A finger slides a resistor to where it goes.
    expect(dragged('resistor', { pointerType: 'touch' })).not.toEqual(['c5 h19']);
  });

  it('doesn’t reach off the end of the board, or back into its own rail', () => {
    for (const [hole, turns] of [
      ['a30', 0],
      ['T+10', 3],
      ['B-10', 1],
    ] as const) {
      const { part, said } = put('resistor', hole, turns);
      expect(part, hole).toBeUndefined();
      expect(said.at(-1)).toBe('No hole for the other leg there');
    }
  });
});

it('a transistor made another type that has its legs the other way round is turned to match', () => {
  const doc = createDoc();
  doc.parts.push({ id: 'q', def: '2N3904', pins: ['a30', 'a31', 'a32'].map((hole) => ({ board: 'b1', hole })) });
  const d = desk(doc);
  const legs = (): string => holesOf(d.store.doc.parts[0]);
  const was = legs();
  d.tools.select({ kind: 'part', id: 'q' });
  d.tools.setDef('S8050');
  expect(legs()).toBe(was);
  d.tools.setDef('BC547');
  expect(d.store.doc.parts[0].def).toBe('BC547');
  expect(d.store.doc.parts[0].pins.map((p) => p.hole)).toEqual(['a32', 'a31', 'a30']);
  d.tools.setDef('2N3904');
  expect(legs()).toBe(was);
});
