// An Arduino Uno is two things in a circuit: a board on the desk, with holes that wires go in, and a part, whose pins
// are all of those holes and which holds the program and how it's powered. Neither is ever there without the other: this
// is what pairs them. Whatever moves boards moves it, and whatever goes by parts runs it, without either knowing.

import { isUno, type BoardType } from './breadboard';
import {
  allocId,
  type BoardDoc,
  type CircuitDoc,
  type HoleRef,
  type Id,
  type PartContents,
  type PartDoc,
} from './circuit';
import { UNO_SOCKETS } from './uno';

/** The pins of the Uno that's a board: its sockets, pin 1 first. */
export const unoPins = (board: Id): HoleRef[] => UNO_SOCKETS.map(({ hole }) => ({ board, hole }));

/** The part that a board on the desk is, if it's an Uno. */
export const partOfBoard = (doc: CircuitDoc, board: Id): PartDoc | undefined =>
  doc.parts.find((p) => p.def === 'uno' && p.pins[0].board === board);

/** The board on the desk that a part is, if it's an Uno. */
export const boardOfPart = (doc: CircuitDoc, part: Pick<PartDoc, 'def' | 'pins'>): BoardDoc | undefined =>
  part.def === 'uno' ? doc.boards.find((b) => b.id === part.pins[0].board) : undefined;

/** Puts an Uno on the desk; returns the ids of the board and of the part. Call inside a store update. */
export function addUno(
  doc: CircuitDoc,
  at: { type: BoardType; x: number; z: number; turned?: true },
  contents: PartContents = {},
): { board: Id; part: Id } {
  const { type, x, z, turned } = at;
  const board = allocId(doc, 'b');
  const part = allocId(doc, 'p');
  doc.boards.push({ id: board, type, x, z, ...(turned ? { turned } : {}) });
  doc.parts.push({ ...contents, id: part, def: 'uno', pins: unoPins(board) });
  return { board, part };
}

/** The boards that parts go in: all but the Unos. */
export const breadboardsOf = (doc: CircuitDoc): BoardDoc[] => doc.boards.filter((b) => !isUno(b.type));

/** Whether there's more than one breadboard, for each to be called by its number. Rails clipped to one are part of it. */
export const breadboardsNumbered = (doc: CircuitDoc): boolean => breadboardsOf(doc).filter((b) => !b.on).length > 1;
