import { describe, expect, it } from 'vitest';
import { boardsOf, partsCsv } from '../src/shared/bom';
import { createDoc } from '../src/engine/circuit';

const list = (types: [string, string?][]) =>
  boardsOf(types.map(([type, on], i) => ({ id: `b${i}`, type, on }) as never)).map((b) => `${b.name} × ${b.count}`);

describe('the boards in the parts list', () => {
  it('counts a body and two rails of its size as one breadboard, clipped on or loose', () => {
    expect(list([['bb830'], ['core-bb830'], ['strip-bb830-top', 'b1'], ['strip-bb830-bottom']])).toEqual([
      'Breadboard × 2',
    ]);
    expect(list([['core-bb400'], ['strip-bb400-top'], ['strip-bb400-bottom', 'b0']])).toEqual(['Half breadboard × 1']);
  });

  it('lists what is left over as boards without rails and power rails, by size', () => {
    expect(
      list([['strip-bb830-top'], ['core-bb830'], ['mini'], ['bb400'], ['core-bb400'], ['strip-bb400-bottom', 'b4']]),
    ).toEqual([
      'Breadboard without rails × 1',
      'Power rail × 1',
      'Half breadboard × 1',
      'Half breadboard without rails × 1',
      'Half breadboard power rail × 1',
      'Mini breadboard × 1',
    ]);
  });

  it('gives each board its own reference in the CSV', () => {
    const doc = createDoc();
    doc.boards = [
      { id: 'b1', type: 'bb830', x: 0, z: 0 },
      { id: 'b2', type: 'core-bb830', x: 0, z: 60 },
    ];
    const csv = partsCsv(doc);
    expect(csv).toContain('BB1,1,Breadboard,830 holes');
    expect(csv).toContain('BB2,1,Breadboard without rails,630 holes');
  });
});
