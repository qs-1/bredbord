// Every part there is, taken through everything a part has to be on: forget one of these and it's on the desk but
// does nothing, or can't be found, or stops the desk being drawn.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { autoTags } from '../src/app/circuits';
import { SceneSync } from '../src/app/scene-sync';
import type { Store } from '../src/app/store';
import { Fit } from '../src/app/tools/fit';
import { placementFor } from '../src/app/tools/placement';
import { optionsOf, pinsOf } from '../src/embed-options';
import { BOARD_HEIGHT, specOf } from '../src/engine/breadboard';
import { createDoc, type CircuitDoc, type PartDoc } from '../src/engine/circuit';
import { unoPins } from '../src/engine/desk-boards';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { aroundOf, defaultValue, PART_LIST, pinCount, type PartDef } from '../src/engine/parts';
import { partSymbol } from '../src/engine/schematic/symbols';
import { CHIP_MODELS } from '../src/engine/sim/chips';
import { MODULE_MODELS } from '../src/engine/sim/modules';
import { Simulator } from '../src/engine/sim/simulator';
import { aboutPart } from '../src/ui/about';
import { CATALOGUE } from '../src/ui/catalogue';
import { MODULE_PICTURES } from '../src/ui/module-pictures';
import { partPictureBody } from '../src/ui/part-picture';
import { partRef } from '../src/ui/refs';
import { MODULE_VIEWS, moduleObstacles } from '../src/view/modules';

/** Parts that share the tile of another, which a choice on their card turns it into. */
const SAME_TILE = /^(led-|7seg-|resistor-(half|\dw)$|1N4007$|1N4733A$|2N2222$|BC5[45]7$|S8050$|dip-switch-4$|i2s-amp$)/;

/** A desk to have it on. An Uno lies on it by itself. */
function deskFor(def: PartDef): CircuitDoc {
  const doc = createDoc();
  if (def.kind === 'uno') doc.boards.push({ id: 'u1', type: 'uno', x: 0, z: 100 });
  return doc;
}

/** Puts a part on a board as a person does, the first place it fits along it. */
function put(def: PartDef): PartDoc | null {
  if (def.kind === 'uno') return { id: 'p1', def: def.id, pins: unoPins('u1') };
  const doc = createDoc();
  const [board] = doc.boards;
  const spec = specOf(board);
  const sync = { occupancy: new Map(), covered: new Map(), bodyClash: () => null } as unknown as SceneSync;
  const fit = new Fit({ doc } as unknown as Store, sync);
  for (const row of [def.kind === 'power' ? 'T+' : 'a', 'e', 'j'])
    for (let col = 1; col < 60; col++) {
      const hole = spec.hole(`${row}${col}`);
      if (!hole) continue;
      const hit = { ref: { board: 'b1', hole: hole.name }, board, hole };
      const world = new THREE.Vector3(hole.x, BOARD_HEIGHT, hole.z);
      const o = { flipped: false, direction: 0, spanFrom: null };
      const p = placementFor(fit, def, { ...hit, world } as never, o, undefined, defaultValue(def));
      if (p?.valid) return { id: 'p1', def: def.id, pins: p.pins, value: defaultValue(def) };
    }
  return null;
}

describe.each(PART_LIST.map((def) => [def.id, def] as const))('%s', (id, def) => {
  const part = put(def)!;

  it('can be found, put on a board, named and read about', () => {
    if (!SAME_TILE.test(id)) expect(CATALOGUE.some((e) => e.pick.kind === 'part' && e.pick.part === id)).toBe(true);
    expect(partPictureBody(id)).not.toBe('');
    expect(aboutPart(def)?.text).toBeTruthy();
    expect(part, 'fits nowhere').not.toBeNull();
    expect(part.pins).toHaveLength(pinCount(def));
    expect(partRef({ ...createDoc(), parts: [part] }, 'p1')).toMatch(/^[A-Z]+1$/);
  });

  it('has a symbol with all its pins, and its pins on the phone', () => {
    const symbol = partSymbol(part);
    expect(symbol).not.toBeNull();
    if (!('pinNames' in def)) return;
    expect(pinsOf(def)?.names).toHaveLength(def.pinNames.length);
    const drawn = new Set(symbol!.pins.flatMap((p) => p.pins));
    // A chip's unused pins aren't drawn.
    const wanted = def.pinNames.flatMap((name, i) => (name === 'NC' ? [] : [i]));
    expect(wanted.filter((i) => !drawn.has(i)).map((i) => def.pinNames[i])).toEqual([]);
  });

  it('is something to the simulator, and is saved as it is', () => {
    const model = def.kind === 'dip' ? CHIP_MODELS[id] : def.kind === 'module' ? MODULE_MODELS[id] : null;
    if (def.kind === 'dip' || def.kind === 'module') {
      expect(model, 'no model').toBeTruthy();
      const power = model!.passive ? [] : [model!.vcc, model!.gnd];
      for (const pin of [...power, ...model!.inputs, ...model!.outputs])
        expect(pin >= 1 && pin <= pinCount(def)).toBe(true);
      for (const at of (model!.joins ?? []).flat())
        expect(at >= 1 && at <= pinCount(def) + (model!.within ?? 0)).toBe(true);
    }
    const around = aroundOf(def);
    const saved = { ...deskFor(def), parts: [{ ...part, ...(Object.keys(around).length ? { around } : {}) }] };
    const read = readDoc(JSON.parse(JSON.stringify(saved)));
    expect('doc' in read && read.whole && read.doc.parts[0]).toEqual(JSON.parse(JSON.stringify(saved.parts[0])));
    // On a live board with nothing wired to it, it does no harm.
    const doc = { ...deskFor(def), parts: [part] };
    if (def.kind !== 'power')
      doc.parts.push({
        id: 'pwr',
        def: 'power',
        pins: ['T+50', 'T-50', 'B+50', 'B-50'].map((hole) => ({ board: 'b1', hole })),
        state: 1,
      });
    const sim = new Simulator();
    expect(() => sim.run(doc, new Connectivity(doc), new Set(), true)).not.toThrow();
  });

  if (def.kind !== 'module') return;
  it('looks like something, and takes up the room it does', () => {
    const view = MODULE_VIEWS[id];
    expect(MODULE_PICTURES[id]).toBeTruthy();
    const box = new THREE.Box3();
    for (const shape of view.shapes) {
      const g = shape.geometry();
      g.computeBoundingBox();
      box.union(g.boundingBox!);
    }
    // It stands on its pins, and not through the board; one with a lead lies on the desk, which its shapes are measured
    // from (see beside.test.ts).
    expect(box.min.y).toBeGreaterThan(view.lead ? -0.01 : -4);
    expect(!!view.lead).toBe(!!def.beside);
    const rooms = view.rooms;
    const reach = (pick: (r: (typeof rooms)[number]) => number, most: typeof Math.max): number =>
      most(...rooms.map(pick));
    expect(reach((r) => r.x1, Math.max)).toBeGreaterThan(box.max.x - 1.5);
    expect(reach((r) => r.x0, Math.min)).toBeLessThan(box.min.x + 1.5);
    expect(reach((r) => r.z1, Math.max)).toBeGreaterThan(box.max.z - 1.5);
    expect(reach((r) => r.top, Math.max)).toBeGreaterThan(box.max.y - 1.5);
    const at = part.pins.map((_, i) => new THREE.Vector3(i * 2.54, BOARD_HEIGHT, 0));
    expect(moduleObstacles(def, at)).toHaveLength(rooms.length + (view.lead?.rooms.length ?? 0));
    // What it notices and how fast it goes can be set, on the phone too.
    expect(optionsOf(part)).toHaveLength((def.senses?.length ?? 0) + (def.speed ? 1 : 0));
  });
});

it('knows what a circuit is about from its parts', () => {
  expect(autoTags({ pico: 1, 'oled-ssd1306': 1 }).sort()).toEqual(['Displays', 'Raspberry Pi']);
});
