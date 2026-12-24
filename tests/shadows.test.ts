import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { SceneSync } from '../src/app/scene-sync';
import { Store } from '../src/app/store';
import { aroundOf, PARTS } from '../src/engine/parts';
import { ProbePins } from '../src/view/markers';
import { ModuleViews } from '../src/view/modules';
import type { View } from '../src/view/view';
import { Bench, h } from './helpers/bench';
import { usePage } from './helpers/page';

usePage();

// Painting the soft shadows takes the graphics card dozens of passes, so it's only for when something has moved.

it('paints the shadows again for what moves, and not for what doesn’t', () => {
  const paint = vi.fn();
  const draw = vi.fn();
  let mode: (is2D: boolean) => void = () => {};
  const view = {
    is2D: false,
    world: new THREE.Group(),
    onMode: (fn: typeof mode) => (mode = fn),
    onTurn: () => {},
    turnShadows: (lay: (() => void) | null) => lay?.(),
    newCircuit: () => {},
    invalidate: draw,
    invalidateShadows: paint,
    setShadowBounds: () => {},
    redrawLamp: () => {},
  };
  const doc = new Bench().part('r', 'resistor', ['b5', 'b15'], { value: 1000 }).wire('a20', 'a30').doc;
  doc.meters = [{ id: 'm', x: 0, z: 120, mode: 'dcv' }];
  doc.generators = [{ id: 'g', x: 0, z: -120, wave: 'sine', hz: 1000, volts: 5, offset: 0 }];
  const store = new Store(doc);
  new SceneSync(view as unknown as View, store);
  const painted = (change: () => void): number => {
    paint.mockClear();
    draw.mockClear();
    change();
    expect(paint.mock.calls.length + draw.mock.calls.length, 'drawn again').toBeGreaterThan(0);
    return paint.mock.calls.length;
  };

  expect(painted(() => store.update((d) => void (d.name = 'Another name')))).toBe(0);
  expect(painted(() => store.update((d) => void (d.parts[1].around = { light: 3 })))).toBe(0);
  expect(
    painted(() => store.update((d) => void d.wires.push({ id: 'w', a: h('c20'), b: h('c30'), color: 'red' }))),
  ).toBe(1);
  expect(painted(() => store.undo())).toBe(1);
  expect(painted(() => store.update((d) => void (d.parts[1].pins = [h('b6'), h('b16')])))).toBe(1);
  expect(painted(() => store.update((d) => void (d.generators![0].x = 40)))).toBe(1);
  expect(painted(() => store.update((d) => void (d.meters![0].mode = 'ohm')))).toBe(1);
  expect(painted(() => mode(true))).toBe(1);
});

it('says when probe pins have come or gone, for their shadows', () => {
  const pins = new ProbePins();
  expect(pins.set([])).toBe(false);
  expect(pins.set([new THREE.Vector3(1, 0, 2)])).toBe(true);
  expect(pins.set([new THREE.Vector3(1, 0, 2)])).toBe(false);
  expect(pins.set([])).toBe(true);
});

it('paints a joystick’s shadow and a coin cell’s when they’re moved, but not a motor’s at every turn', () => {
  const views = new ModuleViews();
  const on = (def: string, around: Record<string, unknown>, state: unknown = null) => {
    const item = { id: def, def, matrix: new THREE.Matrix4(), state, lights: [], pressed: new Set<string>() };
    return views.update([{ ...item, around: { ...aroundOf(PARTS[def] as never, undefined), ...around } } as never]);
  };
  on('joystick-ky023', { x: 0 });
  expect(on('joystick-ky023', { x: 0 })).toEqual({ changed: false, shades: false });
  expect(on('joystick-ky023', { x: 60 })).toEqual({ changed: true, shades: true });
  on('sensor-ds3231', { cell: 1 });
  expect(on('sensor-ds3231', { cell: 0 })).toEqual({ changed: true, shades: true });
  on('servo-sg90', {}, { angle: 0 });
  expect(on('servo-sg90', {}, { angle: 40 })).toEqual({ changed: true, shades: false });
});
