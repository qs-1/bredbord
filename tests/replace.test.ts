// New parts for burnt-out ones on the desk, how they look till then, and the reset button of a board.

import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDoc, type CircuitDoc, type HoleRef, type PartDoc } from '../src/engine/circuit';
import { BOARDS } from '../src/engine/boards';
import { dipFootprint, dipPinHoles, PARTS } from '../src/engine/parts';
import { hasReset, resetButtonAt } from '../src/view/components';
import { sample } from '../src/view/sample';
import { Smoke } from '../src/view/smoke';
import { desk, useDesk } from './helpers/desk';

const h = (hole: string): HoleRef => ({ board: 'b1', hole });
const BURNT: PartDoc['burnt'] = [{ by: 'amps', at: 1, made: 0.02 }];

const two = (): CircuitDoc => {
  const doc = createDoc();
  doc.parts.push(
    { id: 'led', def: 'led-red', pins: [h('a10'), h('a11')], burnt: BURNT },
    { id: 'r', def: 'resistor', pins: [h('b11'), h('b15')], value: 330, burnt: BURNT },
  );
  return doc;
};

beforeEach(useDesk);

describe('putting in new parts', () => {
  const dead = (doc: CircuitDoc): string[] => doc.parts.filter((p) => p.burnt).map((p) => p.id);

  it('does one, or all of them, in one step that undoes', () => {
    const { store, tools, said, key } = desk(two());
    tools.replaceBurnt('led');
    expect(dead(store.doc)).toEqual(['r']);
    store.undo();
    expect(dead(store.doc)).toEqual(['led', 'r']);
    key('b');
    expect(dead(store.doc)).toEqual([]);
    expect(store.doc.parts[1].value).toBe(330);
    store.undo();
    expect(dead(store.doc)).toEqual(['led', 'r']);
    store.redo();
    key('b');
    expect(said).toEqual(['Nothing is burnt out']);
  });

  it('does the one selected, and another value is a new part too', () => {
    const { store, tools, key } = desk(two());
    tools.select({ kind: 'part', id: 'led' });
    key('b');
    expect(dead(store.doc)).toEqual(['r']);
    tools.select({ kind: 'part', id: 'r' });
    tools.setValue(1000);
    expect(dead(store.doc)).toEqual([]);
  });

  it('does nothing where the circuit is only played', () => {
    const { store, tools } = desk(two());
    tools.playOnly = true;
    tools.replaceBurnt();
    expect(dead(store.doc)).toEqual(['led', 'r']);
  });
});

describe('how a burnt-out part looks', () => {
  type Pieces = { key: string }[];
  const pieces = (sync: object, id: string): Pieces =>
    (sync as { parts: Map<string, { pieces: Pieces }> }).parts.get(id)!.pieces;

  it('is charred, but not its legs, till there’s a new one', () => {
    const { sync, tools } = desk(two());
    const charred = (id: string): number => pieces(sync, id).filter((p) => p.key.endsWith('-burnt')).length;
    expect(charred('led')).toBeGreaterThan(0);
    expect(charred('led')).toBeLessThan(pieces(sync, 'led').length);
    expect(charred('r')).toBeGreaterThan(0);
    tools.replaceBurnt();
    expect([charred('led'), charred('r')]).toEqual([0, 0]);
  });

  it.each(['dip', 'nano'])('has a crater on top of a %s, right over it', (kind) => {
    const doc = createDoc();
    const pins =
      kind === 'nano'
        ? BOARDS.nano.pins.map((_, i) => h(`a${i + 1}`))
        : dipPinHoles(dipFootprint(PARTS['74LS00'])!, 20, false).map(({ row, col }) => h(`${row}${col + 1}`));
    const def = kind === 'nano' ? 'nano' : '74LS00';
    doc.parts.push({ id: 'u', def, pins, burnt: [{ ...BURNT![0], pin: 3 }, BURNT![0]] });
    const { sync } = desk(doc);
    expect(pieces(sync, 'u').filter((p) => p.key.startsWith('crater'))).toHaveLength(2);
    const box = sync.partBounds('u')!.expandByScalar(0.01);
    for (const pin of [undefined, 3]) {
      const at = sync.burntAt('u', pin)!;
      expect(box.containsPoint(at)).toBe(true);
      expect(at.y).toBeGreaterThan((box.min.y + box.max.y) / 2);
    }
    expect(sync.burntAt('u', 3)!.distanceTo(sync.burntAt('u')!)).toBeGreaterThan(2);
  });
});

it('has its shaders ready before anything burns: the crater’s and the smoke’s are asked for with the rest', () => {
  const all: THREE.Material[] = [];
  sample().traverse((o) => o instanceof THREE.Mesh && all.push(...([o.material].flat() as THREE.Material[])));
  expect(all.some((m) => m instanceof THREE.MeshStandardMaterial && !!m.map && m.transparent)).toBe(true);
  expect(all).toContainEqual(expect.objectContaining({ vertexShader: new Smoke().mesh.material.vertexShader }));
});

describe('smoke', () => {
  it('rises, is gone in two seconds, and then costs nothing', () => {
    const smoke = new Smoke();
    expect(smoke.step(0, 1)).toBe(false);
    smoke.puff(new THREE.Vector3(1, 10, 2), false, 0);
    expect(smoke.step(600, 1)).toBe(true);
    expect(smoke.mesh.visible).toBe(true);
    const first = new THREE.Matrix4();
    smoke.mesh.getMatrixAt(0, first);
    expect(new THREE.Vector3().setFromMatrixPosition(first).y).toBeGreaterThan(14);
    smoke.step(2000, 1);
    expect(smoke.mesh.visible).toBe(false);
    expect(smoke.step(2016, 1)).toBe(false);
  });

  it('has no more of it than there’s room for, however much goes at once', () => {
    const smoke = new Smoke();
    for (let i = 0; i < 40; i++) smoke.puff(new THREE.Vector3(i, 0, 0), false, 0);
    smoke.step(500, 1);
    expect(smoke.mesh.count).toBeLessThanOrEqual(48);
  });
});

describe('the reset button on a board', () => {
  it('is on a Nano and an ESP32, and not on a Pico, as on the real ones', () => {
    expect(['nano', 'esp32', 'pico', 'dip'].map(hasReset)).toEqual([true, true, false, false]);
  });

  it.each(['nano', 'esp32'] as const)('is hit from above on a %s, and nothing round it is', (kind) => {
    const n = BOARDS[kind].pins.length;
    const pins = Array.from({ length: n }, (_, i) =>
      i < n / 2
        ? new THREE.Vector3((i - n / 4) * 2.54, 0, 7.62)
        : new THREE.Vector3((n - 1 - i - n / 4) * 2.54, 0, -7.62),
    );
    let hits = 0;
    for (let x = -30; x <= 30; x += 0.5)
      for (let z = -15; z <= 15; z += 0.5)
        if (resetButtonAt(kind, pins, new THREE.Ray(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0)))) hits++;
    // A round spot 2 to 5 mm across, and only one.
    expect(hits).toBeGreaterThan(10);
    expect(hits).toBeLessThan(90);
  });
});
