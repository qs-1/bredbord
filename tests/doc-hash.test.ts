// The fingerprint that tells a circuit changed on another device from one only liked there: it must
// not care how the database reorders the document's keys, and must see any real change.
import { describe, expect, it } from 'vitest';
import { docHash } from '../src/app/circuits';

describe('docHash', () => {
  const doc = { name: 'RAM', boards: [{ id: 'b1', x: 0, y: 0 }], parts: [], wires: [{ a: 'p1', b: 'p2', color: 2 }] };

  it('is the same whatever order the keys come back in', () => {
    const reordered = {
      wires: [{ color: 2, b: 'p2', a: 'p1' }],
      parts: [],
      boards: [{ y: 0, x: 0, id: 'b1' }],
      name: 'RAM',
    };
    expect(docHash(reordered)).toBe(docHash(doc));
  });

  it('ignores keys left undefined, as JSON does', () => {
    expect(docHash({ ...doc, notes: undefined })).toBe(docHash(doc));
  });

  it('changes when the circuit changes', () => {
    expect(docHash({ ...doc, wires: [{ a: 'p1', b: 'p2', color: 3 }] })).not.toBe(docHash(doc));
    expect(docHash({ ...doc, boards: [] })).not.toBe(docHash(doc));
  });
});
