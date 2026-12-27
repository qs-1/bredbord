// An Arduino Uno on the desk, as somebody has it there with a mouse and keys: put down, wired, moved, turned, copied and
// taken off; and the model of it, with leads out of its sockets.

import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { desk, holesOf, useDesk } from './helpers/desk';
import { boardSpec, specOf } from '../src/engine/breadboard';
import { createDoc, type BoardDoc, type CircuitDoc } from '../src/engine/circuit';
import { addUno, partOfBoard } from '../src/engine/desk-boards';
import { readDoc } from '../src/engine/document';
import { partsAlone } from '../src/engine/merge';
import { PARTS } from '../src/engine/parts';
import { BLINK } from '../src/engine/sim/nano';
import { UNO_HEIGHT, UNO_SOCKETS } from '../src/engine/uno';
import { addDeskItem } from '../src/app/tools/edits';
import { clipOf } from '../src/app/tools/group';
import { deskLines } from '../src/shared/on-desk';
import { boardsOf, partsCsv } from '../src/shared/bom';
import { optionsOf } from '../src/embed-options';
import { programmable } from '../src/code/programs';
import { InstanceBatcher } from '../src/view/batcher';
import { partObstacles, partPieces } from '../src/view/components';
import { Leads } from '../src/view/leads';
import { BOARD_LAYER } from '../src/view/lens';
import { wireShape } from '../src/view/wires';

beforeAll(useDesk);

const place = (x: number, z: number) => new THREE.Vector3(x, 0, z);
/** The middle of its board, where there's nothing to press. */
const OFF = 12;

/** A breadboard in the middle and an Uno in front of it, D13 wired to a hole, D12 to one more. */
function wired(): { doc: CircuitDoc; board: string; part: string } {
  const doc = createDoc();
  const { board, part } = addUno(doc, { type: 'uno', x: 0, z: 90 }, { state: BLINK, source: 'void setup() {}' });
  const a = (hole: string) => ({ board, hole });
  doc.wires.push({ id: 'w1', a: a('D13'), b: { board: 'b1', hole: 'j20' }, color: 'yellow' });
  doc.wires.push({ id: 'w2', a: { board: 'b1', hole: 'j22' }, b: a('D12'), color: 'green' });
  return { doc, board, part };
}
const uno = (doc: CircuitDoc): BoardDoc[] => doc.boards.filter((b) => b.type.startsWith('uno'));

describe('an Uno on the desk', () => {
  it('is put down on the desk from its tile, turned with R, and selected with its card', () => {
    const d = desk(createDoc());
    const placed: string[] = [];
    d.tools.onPlaced = (def) => void placed.push(def.id);
    d.tools.startPlacing(PARTS.uno);
    expect([d.tools.carrying, d.tools.carryingBoard, d.tools.mode]).toEqual(['uno', null, 'select']);
    d.point(place(0, 100));
    expect(d.tools.task).toBe('Click the desk to put down the Arduino Uno');
    d.key('r');
    d.key('r');
    d.key('r');
    d.click();
    const { doc } = d.store;
    const [board] = uno(doc);
    expect(board).toMatchObject({ type: 'uno-v', turned: true });
    const part = partOfBoard(doc, board.id)!;
    expect(part).toMatchObject({ def: 'uno', state: BLINK });
    expect(d.tools.selected).toEqual([{ kind: 'part', id: part.id }]);
    expect(placed).toEqual(['uno']);
    // One undo takes both halves of it off, and it opens again whole.
    const read = readDoc(JSON.parse(JSON.stringify(doc)));
    expect('doc' in read && read.whole).toBe(true);
    d.tools.undo();
    expect([d.store.doc.boards.length, d.store.doc.parts.length]).toEqual([1, 0]);
    d.store.redo();
    expect([d.store.doc.boards.length, d.store.doc.parts.length]).toEqual([2, 1]);
  });

  it('is brought in by dragging its tile, and not onto a breadboard', () => {
    const d = desk(createDoc());
    d.tools.beginDragIn(PARTS.uno);
    d.point(place(0, 10));
    d.tools.endDragIn({ clientX: 400, clientY: 300 }, true);
    const [board] = uno(d.store.doc);
    const apart = Math.abs(board.z) - (boardSpec('bb830').width + boardSpec('uno').width) / 2;
    expect(apart).toBeGreaterThanOrEqual(-0.1);
  });

  it('has a wire started from a socket that’s clicked, and ended in one', () => {
    const { doc, board } = wired();
    const d = desk(doc);
    d.point('D7', board);
    expect(d.tools.hoverFields.slice(0, 2)).toEqual(['Arduino Uno', 'D7']);
    expect(d.tools.hintKeys).toEqual([['Click', 'Start a wire']]);
    d.click();
    expect(d.tools.mode).toBe('wire');
    d.point('j30', 'b1');
    d.click();
    d.point('j32', 'b1');
    d.click();
    d.point('GND3', board);
    d.click();
    const ends = d.store.doc.wires.slice(2).map((w) => [w.a.hole, w.b.hole]);
    expect(ends).toEqual([
      ['D7', 'j30'],
      ['j32', 'GND3'],
    ]);
    // One lead to a socket, as in a breadboard's hole.
    d.point('D13', board);
    d.click();
    expect(d.said).toEqual(['That hole already has a lead in it']);
  });

  it('has probes and notes on its sockets, and says which pin is pointed at', () => {
    const { doc, board, part } = wired();
    const d = desk(doc);
    d.point('A3', board);
    d.key('x');
    expect(d.store.doc.probes?.[0].at).toEqual({ board, hole: 'A3' });
    const noted: string[] = [];
    d.tools.onNoteAdded = (at) => void noted.push(at.hole);
    d.key('n');
    expect(noted).toEqual(['A3']);
    expect(d.tools.pointedPin).toEqual({ id: part, pin: UNO_SOCKETS.findIndex((s) => s.hole === 'A3') });
  });

  it('takes no parts in its sockets, only wires', () => {
    const { doc, board } = wired();
    const d = desk(doc);
    for (const id of ['resistor', 'led-red', 'NE555', 'nano', 'lcd-1602-i2c']) {
      d.tools.startPlacing(PARTS[id]);
      d.point('A1', board);
      d.click();
      expect(d.said.pop()).toBe('Only wires go in an Uno’s sockets');
    }
    // Nor one stretched from socket to socket.
    for (const id of ['resistor', 'led-red']) {
      d.tools.startPlacing(PARTS[id]);
      d.drag('A1', 'A3', {}, board);
      expect(d.said.pop(), id).toBe('Only wires go in an Uno’s sockets');
    }
    expect(d.store.doc.parts).toHaveLength(1);
  });

  it('is dragged where it’s wanted, its wires kept in their sockets', () => {
    const { doc, board, part } = wired();
    const d = desk(doc);
    const was = JSON.stringify(d.store.doc);
    const from = place(0, 90);
    d.tools.snapping = false;
    d.drag(from.clone().add(place(OFF, 0)), place(150 + OFF, 60));
    const { boards, wires } = d.store.doc;
    expect(boards.find((b) => b.id === board)).toMatchObject({ x: 150, z: 60 });
    expect(wires).toEqual(doc.wires);
    expect(d.tools.selected).toEqual([{ kind: 'part', id: part }]);
    expect(d.sync.holeWorld({ board, hole: 'D13' })!.y).toBe(UNO_HEIGHT);
    d.tools.undo();
    expect(JSON.stringify(d.store.doc)).toBe(was);
  });

  it('is dragged by its sockets too, where a click starts a wire, and a finger there moves the view', () => {
    const { doc, board } = wired();
    const d = desk(doc);
    d.tools.snapping = false;
    const socket = d.sync.holeWorld({ board, hole: 'D7' })!;
    const where = () => d.store.doc.boards.find((b) => b.id === board)!;
    d.drag(socket, socket.clone().add(place(40, 60)), { pointerType: 'touch', pointerId: 7 });
    expect([where().x, where().z, d.seen.pans > 0]).toEqual([0, 90, true]);
    d.drag(socket, socket.clone().add(place(40, 60)));
    expect([where().x, where().z]).toEqual([40, 150]);
    expect([d.tools.mode, d.store.doc.wires.length]).toEqual(['select', 2]);
  });

  it('has a finger zoom in first, in 2D, where its sockets are too small to tell apart', () => {
    const { doc, board } = wired();
    const d = desk(doc);
    d.seen.flat = true;
    d.seen.mmPerPixel = 0.5;
    d.point('D7', board);
    d.tap();
    expect([d.seen.zooms, d.tools.mode]).toEqual([1, 'select']);
    d.seen.mmPerPixel = 0.05;
    d.point('D7', board);
    d.tap();
    expect([d.seen.zooms, d.tools.mode]).toEqual([1, 'wire']);
  });

  it('has the end of a wire pulled out of a socket and put in another, seen from the side as well', () => {
    for (const from of [new THREE.Vector3(0, 400, 0), new THREE.Vector3(0, 200, 300)]) {
      const { doc, board } = wired();
      const d = desk(doc);
      d.seen.from.copy(from);
      const socket = d.sync.holeWorld({ board, hole: 'D13' })!;
      // Just above the socket, where the wire comes up out of it.
      d.drag(socket.clone().setY(UNO_HEIGHT + 3), 'A2', {}, board);
      const [w] = d.store.doc.wires;
      expect([w.a, w.b.hole], `${from.z}`).toEqual([{ board, hole: 'A2' }, 'j20']);
    }
  });

  it('turns a quarter at a time, and after four is just as it was', () => {
    const { doc, board, part } = wired();
    doc.notes = [{ id: 'n1', at: { board, hole: 'A0' }, text: 'Knob', off: [10, 20] }];
    const d = desk(doc);
    d.tools.select({ kind: 'part', id: part });
    expect(d.tools.canRotate).toBe(true);
    const was = JSON.stringify(d.store.doc);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      d.tools.rotate();
      const b = d.store.doc.boards.find((x) => x.id === board)!;
      seen.push(`${b.type}${b.turned ? ' turned' : ''}`);
      expect(partOfBoard(d.store.doc, board)!.pins).toEqual(doc.parts[0].pins);
    }
    expect(seen).toEqual(['uno-v', 'uno turned', 'uno-v turned', 'uno']);
    expect(JSON.parse(JSON.stringify(d.store.doc))).toEqual(JSON.parse(was));
    // Beside something, it moves out of the way of it.
    d.store.update((x) => void (x.boards.find((b) => b.id === board)!.z = 56));
    d.tools.rotate();
    const b = d.store.doc.boards.find((x) => x.id === board)!;
    expect(b.z - boardSpec('uno-v').width / 2).toBeGreaterThanOrEqual(boardSpec('bb830').width / 2 - 0.1);
  });

  it('is copied, pasted, cut and deleted with its program, and undone', () => {
    const { doc, part } = wired();
    const d = desk(doc);
    d.tools.select({ kind: 'part', id: part });
    d.key('c', true);
    d.key('v', true);
    const both = d.store.doc.parts.filter((p) => p.def === 'uno');
    expect(both).toHaveLength(2);
    expect(both[1]).toMatchObject({ source: 'void setup() {}', state: BLINK });
    expect(both[1].pins[0].board).not.toBe(both[0].pins[0].board);
    // The new one is what's picked, by itself, and its wires to the breadboard aren't copied.
    expect(d.tools.selected).toEqual([{ kind: 'part', id: both[1].id }]);
    expect(d.store.doc.wires).toHaveLength(2);
    d.key('Delete');
    expect(d.store.doc.parts).toHaveLength(1);
    expect(d.store.doc.boards).toHaveLength(2);
    d.tools.select({ kind: 'part', id: part });
    d.key('x', true);
    expect(d.said.pop()).toMatch(/^Cut, without its wires\. Ctrl\+V puts it down/);
    expect([uno(d.store.doc).length, d.store.doc.parts.length, d.store.doc.wires.length]).toEqual([0, 0, 0]);
    d.key('v', true);
    expect(d.store.doc.parts[0]).toMatchObject({ source: 'void setup() {}' });
    for (let i = 0; i < 2; i++) d.tools.undo();
    expect(d.store.doc.wires).toHaveLength(2);
  });

  it('is one of a group of boards, and moves with them', () => {
    const { doc, board } = wired();
    const d = desk(doc);
    d.tools.select({ kind: 'board', id: 'b1' });
    d.point(place(OFF, 90));
    d.click({ shiftKey: true });
    expect(d.tools.selected.map((s) => [s.kind, s.id])).toEqual([
      ['board', 'b1'],
      ['board', board],
    ]);
    d.tools.snapping = false;
    d.drag(place(OFF, 90), place(OFF + 30, 110));
    expect(d.store.doc.boards.map((b) => [b.x, b.z])).toEqual([
      [30, 20],
      [30, 110],
    ]);
    d.key('Delete');
    expect([d.store.doc.boards.length, d.store.doc.parts.length]).toEqual([0, 0]);
  });

  it('goes a hole at a time with the arrow keys', () => {
    const { doc, board, part } = wired();
    const d = desk(doc);
    d.tools.select({ kind: 'part', id: part });
    d.key('ArrowRight');
    expect(d.store.doc.boards.find((b) => b.id === board)!.x).toBeCloseTo(2.54, 6);
  });

  it('keeps a wire’s end when what’s at the other end is moved', () => {
    const { doc, board } = wired();
    const [a, b] = ['a20', 'a24'].map((hole) => ({ board: 'b1', hole }));
    doc.parts.push({ id: 'r', def: 'resistor', pins: [a, b], value: 220 });
    const d = desk(doc);
    d.tools.pick([
      { kind: 'part', id: 'r' },
      { kind: 'wire', id: 'w1' },
    ]);
    d.key('ArrowRight');
    const w = d.store.doc.wires[0];
    expect([w.a, w.b.hole]).toEqual([{ board, hole: 'D13' }, 'j21']);
    expect(d.store.doc.parts[1].pins[0].hole).toBe('a21');
  });

  it('has leads from the instruments put in its sockets', () => {
    const { doc, board } = wired();
    doc.meters = [{ id: 'm', x: 150, z: 90, mode: 'dcv' }];
    addDeskItem(doc, 'scope4', { x: -250, z: 90 });
    const [scope] = doc.scopes!;
    const d = desk(doc);
    for (const [instrument, from, to] of [
      ['m', 'V', 'A0'],
      ['m', 'COM', 'GND2'],
      [scope.id, 'CH1', 'D9'],
    ]) {
      d.point(from, instrument);
      d.click();
      d.point(to, board);
      d.click();
      const { a, b } = d.store.doc.wires.at(-1)!;
      expect([a.hole, b]).toEqual([from, { board, hole: to }]);
      d.tools.cancel();
      d.tools.cancel();
    }
    expect(d.sync.connectivity.connected({ board: 'm', hole: 'COM' }, { board, hole: 'GND3' })).toBe(true);
  });

  it('has a socket seen through what’s in front of it, but for what stands on it itself', () => {
    const doc = createDoc();
    const { board } = addUno(doc, { type: 'uno', x: 0, z: 90 }, { state: BLINK });
    const behind = (...from: [number, number, number]): string[] => {
      const d = desk(doc);
      d.seen.from.set(...from);
      d.tools.setMode('wire');
      return UNO_SOCKETS.map((s) => s.hole).filter((hole) => (d.point(hole, board), d.seen.peeked));
    };
    // From low down, its own USB socket and jack are in front of some.
    const low = [-1, 1].map((side) => behind(-200, 20, 200 * side));
    expect(low).toEqual([[], []]);
    doc.wires.push({ id: 'w', a: { board, hole: 'D0' }, b: { board: 'b1', hole: 'j10' }, color: 'red' });
    expect(behind(200, 100, 0)).toContain('D4');
    // It's drawn again with the boards for that, or there'd be bare desk where it is.
    const batcher = new InstanceBatcher();
    batcher.rebuild(
      partPieces(
        PARTS.uno,
        UNO_SOCKETS.map((s) => new THREE.Vector3(s.x, UNO_HEIGHT, s.z)),
      ),
    );
    const boards = new THREE.Layers();
    boards.set(BOARD_LAYER);
    expect(batcher.group.children.every((mesh) => mesh.layers.test(boards))).toBe(true);
  });

  it('isn’t somewhere to paste parts', () => {
    const { doc } = wired();
    doc.parts.push({
      id: 'r',
      def: 'resistor',
      pins: ['a20', 'a24'].map((hole) => ({ board: 'b1', hole })),
      value: 220,
    });
    const d = desk(doc);
    d.tools.select({ kind: 'part', id: 'r' });
    d.key('c', true);
    d.tools.select({ kind: 'board', id: 'b1' });
    d.key('Delete');
    d.key('v', true);
    expect(d.said.pop()).toBe('Put down a breadboard for it first');
  });

  it('isn’t pasted with a wire that was copied off it, in another tab too', () => {
    const { doc } = wired();
    const kept = readDoc(JSON.parse(JSON.stringify(partsAlone(doc, new Set(['w1'])))));
    const clip = 'doc' in kept ? clipOf(kept.doc) : null;
    expect([clip?.parts.length, clip?.wires.length]).toEqual([0, 1]);
  });

  /** What's on the breadboard and in the Uno: a resistor with a wire from D13 to one leg, and one from D12 to the other. */
  function withResistor() {
    const { doc, board } = wired();
    const pins = ['g20', 'g22'].map((hole) => ({ board: 'b1', hole }));
    doc.parts.push({ id: 'r', def: 'resistor', pins, value: 220 });
    return { doc, board };
  }

  it('keeps its wires to itself when what they go to is copied, which is said, and can be put anywhere', () => {
    const { doc, board } = withResistor();
    const d = desk(doc);
    d.key('a', true);
    d.key('c', true);
    expect(d.said).toEqual(['Without 2 wires to the Uno, as a socket takes only one']);
    d.point('g40', 'b1');
    d.click();
    const { parts, wires } = d.store.doc;
    expect([holesOf(parts.at(-1)!), wires.length]).toEqual(['g40 g42', 2]);
    // The same by dragging with Alt held.
    d.tools.pick([
      { kind: 'part', id: 'r' },
      { kind: 'wire', id: 'w1' },
    ]);
    d.drag('g21', 'g51', { altKey: true }, 'b1');
    expect(d.said.at(-1)).toBe('Without a wire to the Uno, as a socket takes only one');
    expect([d.store.doc.parts.length, d.store.doc.wires.length]).toEqual([4, 2]);
    // Nor is there one on another desk for them to go to.
    d.key('a', true);
    d.key('c', true);
    d.store.update((x) => {
      x.boards = x.boards.filter((b) => b.id !== board);
      x.parts = [];
      x.wires = [];
    });
    d.key('v', true);
    expect(d.said.at(-1)).toBe('Without 2 wires to something that isn’t on this desk');
  });

  it('has its wires back in their sockets when what they go to is cut and put somewhere else', () => {
    const { doc, board } = withResistor();
    const d = desk(doc);
    d.key('a', true);
    d.key('x', true);
    expect([d.store.doc.parts.length, d.store.doc.wires.length]).toEqual([1, 0]);
    d.key('v', true);
    d.point('g40', 'b1');
    d.click();
    const ends = d.store.doc.wires.map((w) => [w.a, w.b].map((r) => `${r.board === board ? 'uno ' : ''}${r.hole}`));
    expect(ends).toEqual([
      ['uno D13', 'j40'],
      ['j42', 'uno D12'],
    ]);
    // Another can't have those sockets too.
    d.key('v', true);
    expect(d.said.at(-1)).toBe('Without 2 wires to the Uno, as a socket takes only one');
  });
});

describe('an Uno in the lists', () => {
  it('is a part with a name, and no breadboard', () => {
    const { doc } = wired();
    const lines = deskLines(doc);
    expect(lines.filter((l) => l.section === 'Parts').map((l) => [l.ref, l.name])).toEqual([['U1', 'Arduino Uno']]);
    expect(lines.filter((l) => l.section === 'Breadboards').map((l) => l.name)).toEqual(['Full breadboard']);
    expect(boardsOf(doc.boards)).toHaveLength(1);
    expect(partsCsv(doc)).toContain('U1,1,Arduino Uno,ATmega328P');
  });

  it('has a Nano’s programs, and its own size', () => {
    const [mine, nano] = ['uno', 'nano'].map((def) => programmable({ id: 'p', def, pins: [], state: BLINK })!);
    expect(mine.code!.starter({ id: 'p', def: 'uno', pins: [], state: BLINK })).toBe(
      nano.code!.starter({ id: 'p', def: 'nano', pins: [], state: BLINK }),
    );
    expect([mine.code!.action, nano.code!.action]).toEqual(['Write to Uno', 'Write to Nano']);
  });

  it('is powered from the phone’s card too', () => {
    const part = { id: 'p', def: 'uno', pins: [], state: BLINK, unplugged: true as const, jack: 7.5 };
    const [usb, jack] = optionsOf(part);
    expect([usb.id, usb.current, jack.id, jack.current]).toEqual(['usb', '0', 'jack', '7.5']);
    expect(jack.choices.map((c) => c.label)).toEqual(['7.5 V', 'Empty', '7 V', '9 V', '12 V']);
  });
});

describe('the model of an Uno', () => {
  const ways = (['uno', 'uno-v'] as const).flatMap((type) =>
    ([undefined, true] as const).map((turned) => ({ id: 'u', type, turned, x: 40, z: -30 })),
  );
  const pinsOf = (b: (typeof ways)[number]) =>
    UNO_SOCKETS.map(({ hole }) => {
      const at = specOf(b).hole(hole)!;
      return new THREE.Vector3(b.x + at.x, UNO_HEIGHT, b.z + at.z);
    });

  it.each(ways)('is where its sockets are, $type turned $turned, and takes up the desk its outline has', (b) => {
    const pins = pinsOf(b);
    const pieces = partPieces(PARTS.uno, pins);
    const box = new THREE.Box3();
    for (const p of pieces) {
      p.geometry.computeBoundingBox();
      box.union(p.geometry.boundingBox!.clone().applyMatrix4(p.matrix));
    }
    const { length, width } = specOf(b);
    const [w, d] = [box.max.x - box.min.x, box.max.z - box.min.z];
    expect(Math.abs(w - length)).toBeLessThan(0.3);
    expect(Math.abs(d - width)).toBeLessThan(0.3);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.01);
    expect(box.max.y).toBeLessThan(16);
    // As many draws as other boards take, or thereabouts.
    expect(pieces.length).toBeLessThan(20);
    // Its solid pieces are as high as what's drawn there, and there's one under every socket.
    const solid = partObstacles(PARTS.uno, pins);
    for (const p of pins) {
      const under = solid.filter((o) => o.distance(p.x, p.z) === 0);
      expect(Math.max(...under.map((o) => o.top))).toBeCloseTo(UNO_HEIGHT, 3);
    }
    expect(Math.max(...solid.map((o) => o.top))).toBeCloseTo(box.max.y, 0);
  });

  it('has leads come out of its sockets from above and go down into a breadboard’s holes', () => {
    const pins = pinsOf(ways[0]);
    const from = pins[UNO_SOCKETS.findIndex((s) => s.hole === 'D13')];
    const to = new THREE.Vector3(40, 8.5, -200);
    const [laid] = new Leads().route([{ path: [from, to] }], {
      obstacles: partObstacles(PARTS.uno, pins),
      boards: [{ minX: -60, maxX: 100, minZ: -240, maxZ: -170 }],
      jumpers: [],
    });
    const shape = wireShape(from, to, [], laid);
    // Bare at both ends, in the socket and in the hole.
    expect(shape.bareA.at(-1)!.y).toBeLessThan(UNO_HEIGHT);
    expect(shape.bareA.at(-1)!.y).toBeGreaterThan(UNO_HEIGHT - 5);
    expect(shape.bareB.at(-1)!.y).toBeLessThan(8.5);
    const [first, last] = [shape.insulation[0], shape.insulation.at(-1)!];
    expect(first.y).toBeCloseTo(UNO_HEIGHT + 0.9, 1);
    expect(last.y).toBeCloseTo(8.5 + 0.9, 1);
    expect([first.x, first.z]).toEqual([from.x, from.z]);
    // It lies on the desk between the two, and goes through nothing of the Uno's.
    expect(Math.min(...shape.insulation.map((p) => p.y))).toBeLessThan(3);
    for (const p of shape.insulation) {
      if (Math.hypot(p.x - from.x, p.z - from.z) < 1.2) continue;
      for (const o of partObstacles(PARTS.uno, pins))
        if (o.distance(p.x, p.z) === 0) expect(p.y).toBeGreaterThan(o.top);
    }
  });
});
