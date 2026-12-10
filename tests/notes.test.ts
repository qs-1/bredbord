import { describe, expect, it } from 'vitest';
import { createDoc, NOTE_MAX, NOTE_REACH, type CircuitDoc } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { boardWithParts, mergeInto } from '../src/engine/merge';
import { deleteItem } from '../src/app/tools/edits';

const read = (raw: unknown): CircuitDoc => {
  const r = readDoc(raw);
  if ('error' in r) throw new Error(r.error);
  return r.doc;
};

const withNote = (): CircuitDoc => {
  const doc = createDoc();
  doc.notes = [{ id: `n${doc.nextId++}`, at: { board: doc.boards[0].id, hole: 'e10' }, text: 'Clock' }];
  return doc;
};

describe('notes on the board', () => {
  it('are kept in a saved circuit', () => {
    const doc = withNote();
    expect(read(JSON.parse(JSON.stringify(doc))).notes).toEqual(doc.notes);
  });

  it('drop empty, unplaced or broken notes, and cut long ones', () => {
    const doc = createDoc();
    const board = doc.boards[0].id;
    const raw = JSON.parse(JSON.stringify(doc));
    raw.notes = [
      { id: 'n90', at: { board, hole: 'a1' }, text: 'x'.repeat(NOTE_MAX + 50) },
      { id: 'n91', at: { board, hole: 'a2' }, text: '   ' },
      { id: 'n92', at: { board: 'nowhere', hole: 'a3' }, text: 'Lost' },
      { id: 'n93', at: { board, hole: 'a4' } },
    ];
    const notes = read(raw).notes ?? [];
    expect(notes.map((n) => n.id)).toEqual(['n90']);
    expect(notes[0].text).toHaveLength(NOTE_MAX);
  });

  it('keep a label moved off its hole, and drop a spot that is broken or too far', () => {
    const doc = withNote();
    doc.notes![0].off = [12.5, -30];
    expect(read(JSON.parse(JSON.stringify(doc))).notes![0].off).toEqual([12.5, -30]);
    const raw = JSON.parse(JSON.stringify(doc));
    raw.notes[0].off = [NOTE_REACH + 1, 0];
    expect(read(raw).notes![0].off).toBeUndefined();
    raw.notes[0].off = ['a', 2];
    expect(read(raw).notes![0]).toEqual({ id: doc.notes![0].id, at: doc.notes![0].at, text: 'Clock' });
  });

  it('go with their board when it is copied in, and are renamed', () => {
    const doc = withNote();
    const board = doc.boards[0].id;
    doc.notes![0].off = [5, 5];
    const copy = boardWithParts(doc, board)!;
    expect(copy.notes?.map((n) => n.text)).toEqual(['Clock']);
    expect(copy.notes?.[0].off).toEqual([5, 5]);
    const merged = mergeInto(doc, copy, 200, 0);
    expect(doc.notes).toHaveLength(2);
    expect(doc.notes![1].at.board).toBe(merged.boards[0]);
    expect(doc.notes![1].id).not.toBe(doc.notes![0].id);
  });

  it('go when their board is deleted', () => {
    const doc = withNote();
    deleteItem(doc, { kind: 'board', id: doc.boards[0].id });
    expect(doc.notes).toEqual([]);
  });
});
