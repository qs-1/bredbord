import { readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { boardSpot, railSpan } from '../src/app/tools/desk';
import { Fit } from '../src/app/tools/fit';
import { turnBoard } from '../src/app/tools/edits';
import { placementFor } from '../src/app/tools/placement';
import type { HoleHit, SceneSync } from '../src/app/scene-sync';
import type { Store } from '../src/app/store';
import {
  BOARD_HEIGHT,
  boardSpec,
  canTurn,
  RAILED,
  specOf,
  TERMINAL_GRID_ROW,
  type BoardType,
} from '../src/engine/breadboard';
import { emptyDoc, type BoardDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { dipFootprint, PARTS } from '../src/engine/parts';
import { clippedTo, clipTarget, detachRails, rejoinRails } from '../src/engine/rails';

const DIR = 'src/app/examples';
const EXAMPLES = readdirSync(DIR).filter((f) => f.endsWith('.json'));
const open = (text: string): CircuitDoc => {
  const r = readDoc(JSON.parse(text));
  if ('error' in r) throw new Error(r.error);
  return r.doc;
};
const example = (f: string): CircuitDoc => open(readFileSync(`${DIR}/${f}`, 'utf8'));

const at = (doc: CircuitDoc, r: HoleRef): { x: number; z: number } => {
  const b = doc.boards.find((x) => x.id === r.board)!;
  const h = specOf(b).hole(r.hole)!;
  return { x: b.x + h.x, z: b.z + h.z };
};

describe('turning a board half way round', () => {
  for (const f of EXAMPLES) {
    it(`leaves ${f} exactly as it was after two turns, whichever board is turned`, () => {
      const doc = example(f);
      const was = JSON.stringify(doc);
      for (const b of doc.boards.filter((x) => !x.on && canTurn(x.type))) {
        turnBoard(doc, b.id);
        expect(JSON.stringify(doc)).not.toBe(was);
        // Saved and opened again half way, as an autosave would.
        Object.assign(doc, open(JSON.stringify(doc)));
        turnBoard(doc, b.id);
        expect(JSON.stringify(doc)).toBe(was);
      }
    });
  }

  it('moves every hole to the opposite side and changes nothing in the circuit', () => {
    const doc = example('4-bit-counter.breadboard.json');
    const before = structuredClone(doc);
    const id = doc.boards[0].id;
    turnBoard(doc, id);
    expect(doc.parts).toEqual(before.parts);
    expect(doc.wires.map((w) => [w.a, w.b])).toEqual(before.wires.map((w) => [w.a, w.b]));
    const { x, z } = doc.boards[0];
    const [was, now] = [new Connectivity(before), new Connectivity(doc)];
    for (const h of specOf(doc.boards[0]).holes) {
      const r = { board: id, hole: h.name };
      expect(now.netOf(r)).toBe(was.netOf(r));
      expect(at(doc, r).x).toBeCloseTo(2 * x - at(before, r).x, 9);
      expect(at(doc, r).z).toBeCloseTo(2 * z - at(before, r).z, 9);
      expect(specOf(doc.boards[0]).nearestHole(h.x + 0.3, h.z - 0.3)?.name).toBe(h.name);
    }
  });

  it('takes its rails, bends and note labels round with it, and back', () => {
    const doc = emptyDoc();
    doc.boards = [
      { id: 'b1', type: 'bb830', x: 12.34, z: -5.6 },
      { id: 'b2', type: 'bb400', x: 200, z: 0 },
    ];
    doc.wires = [
      {
        id: 'w1',
        a: { board: 'b1', hole: 'T+3' },
        b: { board: 'b1', hole: 'a9' },
        color: 'red',
        points: [{ x: 3.1, z: 7.7 }],
      },
      {
        id: 'w2',
        a: { board: 'b1', hole: 'a1' },
        b: { board: 'b2', hole: 'a1' },
        color: 'blue',
        points: [{ x: 90.3, z: 4.2 }],
      },
    ];
    doc.notes = [{ id: 'n1', at: { board: 'b1', hole: 'a1' }, text: 'Clock', off: [10, 0] }];
    doc.nextId = 20;
    const r = detachRails(doc, 'b1');
    if (!('top' in r)) throw new Error(r.reason);
    const was = structuredClone(doc);
    turnBoard(doc, 'b1');
    const top = doc.boards.find((b) => b.id === r.top)!;
    expect(top.turned).toBe(true);
    expect(top.z).toBeGreaterThan(doc.boards[0].z);
    expect(clippedTo(doc, 'b1')).toHaveLength(2);
    expect(doc.wires[0].points).toEqual([{ x: 21.58, z: -18.9 }]);
    expect(doc.wires[1].points).toEqual([{ x: 90.3, z: 4.2 }]);
    expect(doc.notes[0].off).toEqual([-10, 0]);
    // Its rails still go back on while it's turned.
    const whole = structuredClone(doc);
    expect(rejoinRails(whole, 'b1')).toBe(true);
    expect(whole.boards[0]).toEqual({ id: 'b1', type: 'bb830', x: 12.34, z: -5.6, turned: true });
    turnBoard(doc, 'b1');
    expect(doc).toEqual(was);
  });

  for (const type of RAILED)
    for (const left of [['top', 'bottom'], ['top'], ['bottom'], []])
      it(`turns a ${type} with ${left.join(' and ') || 'neither'} rail on, and back`, () => {
        const doc = emptyDoc();
        doc.boards = [{ id: 'b1', type, x: 33.3, z: -12.34 }];
        doc.nextId = 2;
        const r = detachRails(doc, 'b1');
        if (!('top' in r)) throw new Error(r.reason);
        doc.boards = doc.boards.filter((b) => b.id === 'b1' || left.some((s) => r[s as 'top' | 'bottom'] === b.id));
        doc.wires = doc.boards.map((b, i) => ({
          id: `w${i}`,
          a: { board: b.id, hole: specOf(b).holes[0].name },
          b: { board: 'b1', hole: `c${i + 5}` },
          color: 'red' as const,
          points: [{ x: 30.1 + i, z: -40.7 }],
        }));
        const was = structuredClone(doc);
        turnBoard(doc, 'b1');
        for (const b of doc.boards) {
          const before = was.boards.find((x) => x.id === b.id)!;
          expect(b.turned).toBe(true);
          for (const h of specOf(b).holes) {
            const [p, q] = [at(was, { board: b.id, hole: h.name }), at(doc, { board: b.id, hole: h.name })];
            expect(p.x + q.x).toBeCloseTo(2 * 33.3, 6);
            expect(p.z + q.z).toBeCloseTo(2 * -12.34, 6);
          }
          // Still flush against its board, so still clipped to it.
          if (b.id !== 'b1') expect([clipTarget(doc.boards, b), b.on]).toEqual(['b1', before.on]);
        }
        turnBoard(doc, 'b1');
        expect(doc).toEqual(was);
      });

  it('needs room on the other side for a rail that’s only on one', () => {
    const doc = emptyDoc();
    doc.boards = [{ id: 'b1', type: 'bb830', x: 0, z: 0 }];
    doc.nextId = 2;
    const r = detachRails(doc, 'b1');
    if (!('top' in r)) throw new Error(r.reason);
    doc.boards = doc.boards.filter((b) => b.id !== r.bottom);
    const spot = () => {
      const span = railSpan(doc, 'b1')!;
      return boardSpot(doc, 'b1', 'core-bb830', 0, 0, { ...span, cx: -span.cx, cz: -span.cz }, false);
    };
    expect(spot().z).toBeCloseTo(0, 1);
    // Another board flush against the side with no rail.
    const gap = (specOf(doc.boards[0]).width + boardSpec('bb830').width) / 2;
    doc.boards.push({ id: 'b9', type: 'bb830', x: 0, z: gap });
    expect(Math.abs(spot().z)).toBeGreaterThan(1);
  });

  it('leaves a rail turned on its own out of its board until it’s turned back', () => {
    const doc = emptyDoc();
    doc.boards = [{ id: 'b1', type: 'bb400', x: 0, z: 0 }];
    doc.nextId = 2;
    const r = detachRails(doc, 'b1');
    if (!('top' in r)) throw new Error(r.reason);
    turnBoard(doc, r.top);
    expect(rejoinRails(doc, 'b1')).toBe(false);
    turnBoard(doc, r.top);
    expect(rejoinRails(doc, 'b1')).toBe(true);
  });
});

/** The scene, as far as working out where things fit asks of it. */
function fitOn(boards: BoardDoc[]): { fit: Fit; hover: (b: BoardDoc, x: number, z: number) => HoleHit } {
  const doc = { ...emptyDoc(), boards };
  const spec = (r: HoleRef) => specOf(boards.find((b) => b.id === r.board)!);
  const sync = {
    occupancy: new Map(),
    covered: new Map(),
    bodyClash: () => null,
    hole: (r: HoleRef) => spec(r).hole(r.hole),
    holeWorld: (r: HoleRef) => {
      const p = at(doc, r);
      return new THREE.Vector3(p.x, BOARD_HEIGHT, p.z);
    },
    holeNear: (x: number, z: number, reach = 0.5) => {
      for (const b of boards) {
        const h = specOf(b).nearestHole(x - b.x, z - b.z, reach);
        if (h) return { board: b.id, hole: h.name };
      }
      return null;
    },
    rowSeen: (r: HoleRef) => {
      const row = spec(r).hole(r.hole)!.row;
      return boards.find((b) => b.id === r.board)!.turned ? TERMINAL_GRID_ROW.j - row : row;
    },
  } as unknown as SceneSync;
  const hover = (b: BoardDoc, x: number, z: number): HoleHit => {
    const hole = specOf(b).nearestHole(x, z, 3)!;
    return {
      ref: { board: b.id, hole: hole.name },
      hole,
      board: b,
      world: new THREE.Vector3(b.x + hole.x, BOARD_HEIGHT, b.z + hole.z),
    };
  };
  return { fit: new Fit({ doc } as unknown as Store, sync), hover };
}

const round = (v: THREE.Vector3[]): number[][] => v.map((p) => [+p.x.toFixed(3) + 0, +p.z.toFixed(3) + 0]);

describe('a turned board', () => {
  it('takes parts where and the way round they’d go on one that isn’t', () => {
    const plain: BoardDoc = { id: 'b1', type: 'bb830', x: 0, z: 0 };
    const turned: BoardDoc = { ...plain, turned: true };
    const [a, b] = [fitOn([plain]), fitOn([turned])];
    let tried = 0;
    for (const def of Object.values(PARTS))
      for (const flipped of [false, true])
        for (const direction of [0, 1, 2, 3])
          for (const [x, z] of [
            [-70, 9],
            [-20.32, 9],
            [2.54, -9],
            [40.64, 4],
            [75, -6],
          ]) {
            const o = { flipped, direction, spanFrom: null };
            const p = placementFor(a.fit, def, a.hover(plain, x, z), o);
            const q = placementFor(b.fit, def, b.hover(turned, x, z), o);
            const where = `${def.id} ${flipped} ${direction} ${x},${z}`;
            expect([q?.valid, q?.reason, q?.facing], where).toEqual([p?.valid, p?.reason, p?.facing]);
            // A button is the same either way round, so only where its legs are matters. A wide chip's rows,
            // d and h, aren't the same distance from the channel: on a turned board it's a row over.
            const wide = dipFootprint(def)?.wide;
            const spots = (w: THREE.Vector3[] | undefined) => {
              const r = round(w ?? []).map(([px, pz]) => [px, wide ? Math.sign(pz) : pz]);
              // A power module's + pins stay in the + rails, which are the other way up.
              if (def.kind === 'power') return r.map(([px]) => px);
              return def.kind === 'button' ? r.map(String).sort() : r;
            };
            expect(spots(q?.world), where).toEqual(spots(p?.world));
            tried++;
          }
    expect(tried).toBeGreaterThan(1000);
  });

  it('keeps a chip dragged over from a board that isn’t across the channel, the same way round', () => {
    const boards: BoardDoc[] = [
      { id: 'b1', type: 'bb830', x: 0, z: 0 },
      { id: 'b2', type: 'bb830', x: 0, z: 60, turned: true },
    ];
    const { fit, hover } = fitOn(boards);
    const o = { flipped: false, direction: 0, spanFrom: null };
    const p = placementFor(fit, PARTS['74LS00'], hover(boards[0], -20.32, 9), o)!;
    const moved = fit.shifted(p.pins, new THREE.Vector3(12.7, 0, 60), true)!;
    expect(new Set(moved.map((r) => r.board))).toEqual(new Set(['b2']));
    const world = moved.map((r) => fit.sync.holeWorld(r)!);
    expect(round(world)).toEqual(round(p.world.map((w) => w.clone().add(new THREE.Vector3(12.7, 0, 60)))));
    expect(new Set(moved.map((r) => r.hole[0]))).toEqual(new Set(p.pins.map((r) => r.hole[0])));
  });

  it('can be any board but the old buses, and is remembered in a saved circuit', () => {
    expect((['bb830', 'core-bb830', 'bb400', 'mini', 'strip-bb830-top'] as BoardType[]).every(canTurn)).toBe(true);
    expect((['data-bus', 'power-rail', 'rail-v', 'rail-20'] as BoardType[]).some(canTurn)).toBe(false);
    const doc = { ...emptyDoc(), boards: [{ id: 'b1', type: 'mini' as const, x: 0, z: 0, turned: true as const }] };
    expect(open(JSON.stringify(doc)).boards).toEqual(doc.boards);
  });
});
