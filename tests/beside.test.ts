// Parts that lie on the desk beside the board, plugged in by a lead: which way they lie from their pins, what room they
// take, that the lead gets there without going through anything, and what turns on them.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { clearDeskSpot } from '../src/app/tools/desk';
import type { HoleHit, SceneSync } from '../src/app/scene-sync';
import type { Store } from '../src/app/store';
import { Fit } from '../src/app/tools/fit';
import { placementFor, type Placement } from '../src/app/tools/placement';
import { BOARD_HEIGHT as H, PITCH, specOf } from '../src/engine/breadboard';
import { createDoc, type BoardDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { PARTS, type ModuleDef } from '../src/engine/parts';
import { Motor } from '../src/engine/sim/modules/motor';
import { Pixels } from '../src/engine/sim/modules/pixels';
import { HELD } from '../src/engine/sim/modules/rc522';
import { Servo } from '../src/engine/sim/modules/servo';
import { Stepper } from '../src/engine/sim/modules/stepper';
import { partObstacles } from '../src/view/components';
import { facingOf } from '../src/view/facing';
import { disposeOwned } from '../src/view/geometry';
import { controlSets, lookOf, moduleAtRest, moduleControlAt, MODULE_VIEWS, moduleObstacles } from '../src/view/modules';
import type { Going, Live } from '../src/view/modules/kit';
import { obstaclesMeet, type Obstacle } from '../src/view/routing';

const TURNING = ['servo-sg90', 'motor-dc', 'stepper-28byj48', 'speaker-8ohm'];
const BATTERIES = ['battery-9v', 'battery-2aa', 'battery-4aa', 'battery-coin'];
const PIXELS = ['pixels-ws2812-8', 'pixels-ws2812-16', 'pixels-ws2812-64', 'pixels-ws2812-30'];
const IDS = [
  ...TURNING,
  ...BATTERIES,
  ...PIXELS,
  'matrix-max7219',
  'sensor-water',
  'sensor-soil',
  'sensor-sound',
  'rfid-rc522',
  'encoder-ky040',
];
const def = (id: string): ModuleDef => PARTS[id] as ModuleDef;
const SERVO = def('servo-sg90');
const MOTOR = def('motor-dc');

/** The middle line of each wire of a lead, by its colour, and how low they come before the board's edge, at `out`. */
function middlesOf(g: THREE.BufferGeometry, out = 0): [THREE.Vector3[][], number] {
  const [at, color] = [g.getAttribute('position'), g.getAttribute('color')];
  const corners = new Map<string, THREE.Vector3[]>();
  let low = Infinity;
  for (let i = 0; i < at.count; i++) {
    const key = [color.getX(i), color.getY(i), color.getZ(i)].join();
    const p = new THREE.Vector3().fromBufferAttribute(at, i);
    corners.set(key, [...(corners.get(key) ?? []), p]);
    if (p.z < out - 0.01) low = Math.min(low, p.y);
  }
  // Seven corners round it at each step along it, and then its two ends.
  const middles = [...corners.values()].map((list) =>
    Array.from({ length: (list.length - 16) / 7 }, (_, k) =>
      list
        .slice(k * 7, k * 7 + 7)
        .reduce((sum, p) => sum.add(p), new THREE.Vector3())
        .divideScalar(7),
    ),
  );
  return [middles, low];
}
/** How near two lines come to each other. */
function apart(a: readonly THREE.Vector3[], b: readonly THREE.Vector3[]): number {
  let near = Infinity;
  const [on, point] = [new THREE.Line3(), new THREE.Vector3()];
  for (let k = 1; k < b.length; k++) {
    on.set(b[k - 1], b[k]);
    for (const p of a) near = Math.min(near, on.closestPointToPoint(p, true, point).distanceTo(p));
  }
  return near;
}

const board = (more: Partial<BoardDoc> = {}): BoardDoc => ({ ...createDoc().boards[0], ...more });
const WIDTH = specOf(board()).width;

/** Where holes of `on` are on the desk. */
const world = (on: BoardDoc, holes: readonly string[]): THREE.Vector3[] =>
  holes.map((name) => {
    const hole = specOf(on).hole(name)!;
    return new THREE.Vector3(on.x + hole.x, H, on.z + hole.z);
  });
/** `n` holes side by side from `row``col`, and which way a part in them lies. */
function lying(
  what: ModuleDef,
  row: string,
  col: number,
  boards: readonly BoardDoc[],
  on = boards[0],
  flipped = false,
) {
  const n = what.pinNames.length;
  const holes = Array.from({ length: n }, (_, i) => `${row}${col + (flipped ? n - 1 - i : i)}`);
  const at = world(on, holes);
  const facing = facingOf(
    what,
    holes.map((hole) => ({ board: on.id, hole })),
    at,
    boards,
  )!;
  return { at, facing, edge: at[0].z + facing };
}

describe('which way a part beside the board lies', () => {
  it('goes off the edge its pins are nearer to', () => {
    const boards = [board()];
    const front = lying(SERVO, 'j', 20, boards);
    const back = lying(SERVO, 'a', 20, boards);
    expect(front.facing).toBeGreaterThan(5);
    expect(front.edge).toBeCloseTo(boards[0].z + WIDTH / 2, 5);
    expect(back.edge).toBeCloseTo(boards[0].z - WIDTH / 2, 5);
    expect(lying(SERVO, 'f', 20, boards).facing).toBeGreaterThan(front.facing);
  });

  it('goes by where the holes are on a board that’s turned round', () => {
    const boards = [board({ turned: true })];
    expect(lying(SERVO, 'a', 20, boards).facing).toBeGreaterThan(0);
    expect(lying(SERVO, 'j', 20, boards).facing).toBeLessThan(0);
  });

  it('goes past other boards in the way, but not those off to the side', () => {
    const own = board();
    const next = board({ id: 'b2', z: own.z + WIDTH });
    const third = board({ id: 'b3', z: own.z + 2 * WIDTH + 10 });
    expect(lying(SERVO, 'j', 20, [own, next]).edge).toBeCloseTo(next.z + WIDTH / 2, 5);
    // Too close behind the second for it to lie between them.
    expect(lying(SERVO, 'j', 20, [third, own, next], own).edge).toBeCloseTo(third.z + WIDTH / 2, 5);
    expect(lying(SERVO, 'a', 20, [own, next]).edge).toBeCloseTo(own.z - WIDTH / 2, 5);
    const aside = board({ id: 'b2', x: own.x + 170, z: own.z + WIDTH });
    expect(lying(SERVO, 'j', 10, [own, aside]).edge).toBeCloseTo(own.z + WIDTH / 2, 5);
    // Room for all of it between two boards: there it stays.
    const far = board({ id: 'b2', z: own.z + WIDTH + 60 });
    expect(lying(SERVO, 'j', 20, [own, far]).edge).toBeCloseTo(own.z + WIDTH / 2, 5);
    expect(lying(def('stepper-28byj48'), 'j', 20, [own, far]).edge).toBeCloseTo(far.z + WIDTH / 2, 5);
  });

  it('is said when it’s placed, moved or half off the end of the board', () => {
    const doc = createDoc();
    const clashes: (number | undefined)[] = [];
    const sync = {
      occupancy: new Map(),
      covered: new Map(),
      bodyClash: (...[, , { facing }]: Parameters<SceneSync['bodyClash']>) => (clashes.push(facing), null),
    } as unknown as SceneSync;
    const fit = new Fit({ doc } as unknown as Store, sync);
    const put = (hole: string): Placement => {
      const found = specOf(doc.boards[0]).hole(hole)!;
      const hit = { ref: { board: 'b1', hole }, board: doc.boards[0], hole: found } as unknown as HoleHit;
      return placementFor(fit, SERVO, hit, { flipped: false, direction: 0, spanFrom: null })!;
    };
    expect(put('j20')).toMatchObject({ valid: true });
    expect(put('j20').facing).toBeGreaterThan(0);
    expect(put('a20').facing).toBeLessThan(0);
    expect(put('a63')).toMatchObject({ valid: false });
    expect(put('a63').facing).toBeLessThan(0);
    // Whatever asks whether it fits has it lying the way it does.
    clashes.length = 0;
    const pins: HoleRef[] = ['a20', 'a21', 'a22'].map((hole) => ({ board: 'b1', hole }));
    fit.bodyReason(SERVO, world(doc.boards[0], ['a20', 'a21', 'a22']), undefined, undefined, pins);
    expect(clashes[0]).toBeLessThan(0);
    // An instrument standing where it would lie.
    const { z } = lying(SERVO, 'j', 20, doc.boards).at[0];
    doc.meters = [{ id: 'm', x: world(doc.boards[0], ['j21'])[0].x, z: z + 60, dial: 'V' } as never];
    expect(put('j20')).toMatchObject({ valid: false, reason: 'The multimeter is in the way there' });
    expect(put('a20').valid).toBe(true);
  });
});

describe('a battery on a power rail', () => {
  const doc = createDoc();
  const sync = { occupancy: new Map(), covered: new Map(), bodyClash: () => null } as unknown as SceneSync;
  const fit = new Fit({ doc } as unknown as Store, sync);
  const put = (hole: string, flipped = false): Placement => {
    const hit = { ref: { board: 'b1', hole }, board: doc.boards[0], hole: specOf(doc.boards[0]).hole(hole)! };
    return placementFor(fit, def('battery-9v'), hit as HoleHit, { flipped, direction: 0, spanFrom: null })!;
  };

  it('has its + in the + row and its − in the − row, whichever of them is pointed at', () => {
    for (const [at, plus, minus] of [
      ['T+10', 'T+10', 'T-10'],
      ['T-12', 'T+12', 'T-12'],
      ['B+7', 'B+7', 'B-7'],
      ['B-50', 'B+50', 'B-50'],
    ])
      for (const flipped of [false, true]) {
        const { pins, valid, facing } = put(at, flipped);
        expect(valid).toBe(true);
        expect(pins.map((p) => p.hole)).toEqual([plus, minus]);
        expect(Math.sign(facing!)).toBe(at.startsWith('T') ? -1 : 1);
      }
    expect(put('c10').pins.map((p) => p.hole)).toEqual(['c10', 'c11']);
  });

  it('has a lead from each, over the board and clear of the other', () => {
    for (const id of BATTERIES)
      for (const far of [false, true])
        for (const rail of [false, true])
          for (const crossed of [false, true])
            for (const out of [4, 7.6, 13.3, 41, 110]) {
              const where = `${id}${far ? ' behind' : ''}${rail ? ' on a rail' : ''} ${out}${crossed ? ' crossed' : ''}`;
              const look = (far && MODULE_VIEWS[id].far) || MODULE_VIEWS[id];
              const g = look
                .lead!.shapes({ out, crossed, rail })
                .find((s) => s.name === 'leads-wires')!
                .geometry();
              const [middles, over] = middlesOf(g, out);
              expect(over, `${where}: through the board`).toBeGreaterThan(0);
              middles.forEach((path, i) => {
                const pin = ((crossed ? 1 - i : i) - 0.5) * PITCH;
                const [x, z] = rail ? [0, pin] : [pin, 0];
                expect(Math.hypot(path[0].x - x, path[0].z - z), where).toBeLessThan(0.1);
              });
              // Touching at most: each is 1.3 mm thick.
              expect(apart(middles[0], middles[1]), where).toBeGreaterThan(1.1);
            }
  });
});

describe('the room it takes', () => {
  const on = (o: Obstacle, b: BoardDoc): boolean => o.maxZ > b.z - WIDTH / 2 + 0.01 && o.minZ < b.z + WIDTH / 2 - 0.01;

  for (const id of IDS)
    it(`${id}: its body on the desk clear of the boards, its lead's end on the board`, () => {
      const boards = [board(), board({ id: 'b2', z: board().z + WIDTH })];
      for (const row of ['a', 'j'])
        for (const flipped of [false, true]) {
          const { at, facing } = lying(def(id), row, 30, boards, boards[0], flipped);
          const all = moduleObstacles(def(id), at, facing);
          const look = lookOf(def(id), facing);
          expect(all).toHaveLength(look.rooms.length + look.lead!.rooms.length);
          const body = all.slice(0, look.rooms.length);
          const lead = all.slice(look.rooms.length);
          for (const o of body) expect(boards.some((b) => on(o, b))).toBe(false);
          expect(Math.min(...body.map((o) => o.bottom))).toBe(0);
          for (const o of lead) {
            expect(o.bottom).toBe(H);
            expect(on(o, boards[0])).toBe(true);
          }
        }
    });

  it('is room for what’s drawn, both sides of the board', () => {
    for (const id of IDS)
      for (const look of [MODULE_VIEWS[id], MODULE_VIEWS[id].far ?? MODULE_VIEWS[id]]) {
        const box = new THREE.Box3();
        for (const shape of look.shapes) {
          const g = shape.geometry();
          g.computeBoundingBox();
          box.union(g.boundingBox!);
        }
        expect(box.min.y).toBeGreaterThan(-0.01);
        expect(box.min.z).toBeGreaterThan(0);
        const { rooms } = look;
        expect(Math.min(...rooms.map((r) => r.x0))).toBeLessThan(box.min.x + 0.6);
        expect(Math.max(...rooms.map((r) => r.x1))).toBeGreaterThan(box.max.x - 0.6);
        expect(Math.min(...rooms.map((r) => r.z0))).toBeLessThan(box.min.z + 0.6);
        expect(Math.max(...rooms.map((r) => r.z1))).toBeGreaterThan(box.max.z - 0.6);
        expect(Math.max(...rooms.map((r) => r.top))).toBeGreaterThan(box.max.y - 0.6);
      }
  });

  it('is kept by neighbours, and by what stands on the desk', () => {
    const boards = [board()];
    const solid = (what: ModuleDef, col: number): Obstacle[] => {
      const { at, facing } = lying(what, 'j', col, boards);
      return partObstacles(what, at, { facing });
    };
    const meet = (a: Obstacle[], b: Obstacle[]): boolean => a.some((x) => b.some((y) => obstaclesMeet(x, y)));
    expect(meet(solid(SERVO, 10), solid(MOTOR, 16))).toBe(true);
    expect(meet(solid(SERVO, 10), solid(MOTOR, 22))).toBe(false);
    expect(meet(solid(SERVO, 10), solid(SERVO, 30))).toBe(false);
    // A meter pushed at the servo stops short of it.
    const doc: CircuitDoc = { ...createDoc() };
    doc.parts.push({
      id: 's',
      def: SERVO.id,
      pins: ['j20', 'j21', 'j22'].map((hole) => ({ board: 'b1', hole })),
    });
    const body = solid(SERVO, 20).filter((o) => o.bottom === 0);
    const [x, z] = [(body[0].minX + body[0].maxX) / 2, (body[0].minZ + body[0].maxZ) / 2];
    const spot = clearDeskSpot(doc, 'meter', x, z, { snapping: false });
    expect(spot.valid).toBe(true);
    expect(Math.hypot(spot.x - x, spot.z - z)).toBeGreaterThan(20);
  });
});

it('is previewed with what turns on it where that will be', () => {
  for (const id of TURNING)
    for (const row of ['a', 'j']) {
      const { at, facing } = lying(def(id), row, 30, [board()]);
      const resting = moduleAtRest(def(id), at, facing)!;
      const { min, max } = new THREE.Box3().setFromObject(resting);
      const rooms = moduleObstacles(def(id), at, facing);
      expect(min.x).toBeGreaterThan(Math.min(...rooms.map((o) => o.minX)) - 0.6);
      expect(max.x).toBeLessThan(Math.max(...rooms.map((o) => o.maxX)) + 0.6);
      expect(min.y).toBeGreaterThan(0);
      expect(Math.sign(min.z - at[0].z)).toBe(Math.sign(facing));
      expect(Math.sign(max.z - at[0].z)).toBe(Math.sign(facing));
      // As one just put down has it: a servo's arm away from you.
      if (id === 'servo-sg90') expect(max.z - min.z).toBeGreaterThan(max.x - min.x);
      disposeOwned(resting);
    }
  expect(moduleAtRest(def('oled-ssd1306'), world(board(), ['a1', 'a2', 'a3', 'a4']))).toBeNull();
  const knobs = moduleAtRest(def('sensor-pir'), world(board(), ['a20', 'a21', 'a22']))!;
  expect(new THREE.Box3().setFromObject(knobs).isEmpty()).toBe(false);
  disposeOwned(knobs);
});

it('a motor just switched on isn’t said to be too weak to turn', () => {
  const motor = new Motor();
  [motor.volts, motor.amps] = [5, 5 / 9];
  expect(motor.says()).toBe('Starting');
  [motor.volts, motor.amps] = [0.4, 0.4 / 9];
  expect(motor.says()).toBe('Not enough to turn it');
});

describe('its lead', () => {
  const at = new THREE.Vector3();
  /** Every corner of the lead's wires, in the lead's frame, with its colour. */
  function* corners(id: string, far: boolean, out: number, crossed: boolean) {
    const look = (far && MODULE_VIEWS[id].far) || MODULE_VIEWS[id];
    const g = look
      .lead!.shapes({ out, crossed })
      .find((s) => s.name === 'leads-wires')!
      .geometry();
    const [p, c] = [g.getAttribute('position'), g.getAttribute('color')];
    for (let i = 0; i < p.count; i++)
      yield { at: at.fromBufferAttribute(p, i), color: new THREE.Color().fromBufferAttribute(c, i).getHexString() };
  }

  for (const id of IDS)
    it(`${id}: goes from its own pins, over the board and down, through neither the board nor the desk`, () => {
      const pins = def(id).pinNames.length;
      for (const far of [false, true])
        for (const crossed of [false, true])
          for (const out of [5, 7.6, 13.3, 26, 41, 68.3, 110, 200]) {
            const where = `${id} ${far ? 'far' : 'near'} ${out}${crossed ? ' crossed' : ''}`;
            const starts = new Map<string, number>();
            let [low, over, deep] = [Infinity, Infinity, 0];
            let triangles = 0;
            for (const { at: p, color } of corners(id, far, out, crossed)) {
              triangles++;
              if (p.z < out - 0.01) over = Math.min(over, p.y);
              low = Math.min(low, p.y);
              deep = Math.max(deep, p.z);
              if (!starts.has(color)) starts.set(color, p.x);
            }
            expect(over, `${where}: through the board`).toBeGreaterThan(0);
            expect(low, `${where}: through the desk`).toBeGreaterThan(-H);
            expect(deep, `${where}: never gets there`).toBeGreaterThan(out + 10);
            expect(triangles).toBeLessThan(3000);
            // The first of each wire is over its own pin, whichever way round they are.
            expect([...starts.values()]).toHaveLength(pins);
            [...starts.values()].forEach((x, i) => {
              const pin = ((crossed ? pins - 1 - i : i) - (pins - 1) / 2) * PITCH;
              expect(Math.abs(x - pin), `${where}: wire ${i}`).toBeLessThan(1);
            });
          }
    });
});

describe('what lights up, either side of the board', () => {
  const LIGHTS = [...PIXELS, 'matrix-max7219'];
  /** What lights up on one as it lies: turned half round behind the board. */
  const lit = (id: string, behind: boolean): THREE.Mesh => {
    const live = lookOf(def(id), behind ? -13.3 : 13.3).live!();
    const frame = new THREE.Group().add(live.object);
    frame.rotation.y = behind ? Math.PI : 0;
    frame.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    frame.traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
    return meshes[0];
  };

  it('a matrix is the right way up to you', () => {
    for (const behind of [false, true]) {
      const mesh = lit('matrix-max7219', behind);
      const [at, uv] = [mesh.geometry.getAttribute('position'), mesh.geometry.getAttribute('uv')];
      const corner = (u: number, v: number): THREE.Vector3 => {
        const i = Array.from({ length: at.count }, (_, k) => k).find((k) => uv.getX(k) === u && uv.getY(k) === v)!;
        return new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld);
      };
      expect(corner(0, 0).z).toBeLessThan(corner(0, 1).z - 30);
      expect(corner(0, 0).x).toBeLessThan(corner(1, 0).x - 30);
    }
  });

  it('throws its light on the desk from where it shines, not from the other end', () => {
    for (const id of PIXELS)
      for (const behind of [false, true]) {
        const live = lookOf(def(id), behind ? -13.3 : 13.3).live!();
        const frame = new THREE.Matrix4().makeRotationY(behind ? Math.PI : 0);
        const first = lit(id, behind) as THREE.InstancedMesh;
        const at = new THREE.Matrix4();
        first.getMatrixAt(0, at);
        const shines = new THREE.Vector3().setFromMatrixPosition(at.premultiply(first.matrixWorld));
        const state = new Pixels(first.count);
        state.colors[0] = 255;
        state.seq++;
        live.update({ state, around: {}, lights: [], pressed: new Set() });
        const lights = live.lights!();
        expect(lights).toHaveLength(1);
        const from = lights[0].at.clone().applyMatrix4(frame);
        expect(Math.hypot(from.x - shines.x, from.z - shines.z), `${id} ${behind}`).toBeLessThan(12);
      }
  });

  it('a stick, a strip and the rows of a panel count from your left, and a ring clockwise', () => {
    const places = (id: string, behind: boolean): THREE.Vector3[] => {
      const mesh = lit(id, behind) as THREE.InstancedMesh;
      return Array.from({ length: mesh.count }, (_, i) => {
        const m = new THREE.Matrix4();
        mesh.getMatrixAt(i, m);
        return new THREE.Vector3().setFromMatrixPosition(m.premultiply(mesh.matrixWorld));
      });
    };
    for (const behind of [false, true]) {
      for (const id of ['pixels-ws2812-8', 'pixels-ws2812-30']) {
        const row = places(id, behind);
        row.slice(1).forEach((p, i) => expect(p.x).toBeGreaterThan(row[i].x + 5));
      }
      const panel = places('pixels-ws2812-64', behind);
      panel.slice(1).forEach((p, i) => {
        if ((i + 1) % 8) expect(p.x).toBeGreaterThan(panel[i].x + 5);
        else expect(p.z).toBeGreaterThan(panel[i].z + 5);
      });
      const ring = places('pixels-ws2812-16', behind);
      const middle = ring.reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(ring.length);
      ring.slice(1).forEach((p, i) => {
        const [a, b] = [ring[i].clone().sub(middle), p.clone().sub(middle)];
        expect(a.x * b.z - a.z * b.x).toBeGreaterThan(0);
      });
    }
  });

  it('put down without turning it, no two wires of its lead go through each other', () => {
    for (const id of LIGHTS)
      for (const behind of [false, true])
        for (const out of [7.6, 13.3, 26]) {
          const { shapes } = lookOf(def(id), behind ? -out : out).lead!;
          const g = shapes({ out, crossed: behind })
            .find((s) => s.name === 'leads-wires')!
            .geometry();
          const [middles] = middlesOf(g);
          const near = Math.min(...middles.flatMap((a, i) => middles.slice(i + 1).map((b) => apart(a, b))));
          expect(near, `${id} ${behind ? 'behind' : 'in front'}, ${out}`).toBeGreaterThan(0.8);
        }
  });
});

describe('what turns on them', () => {
  const going = (state: object | null): Going => ({ state, around: {}, lights: [], pressed: new Set() });
  /** Which way a direction in what turns points on the desk, seen from above, in degrees anticlockwise from the right. */
  const heading = (live: Live, along: THREE.Vector3, behind: boolean): number => {
    const frame = new THREE.Group().add(live.object);
    frame.rotation.y = behind ? Math.PI : 0;
    frame.updateMatrixWorld(true);
    let turning: THREE.Object3D = live.object;
    while (turning.children.length && !(turning.children[0] instanceof THREE.Mesh)) turning = turning.children[0];
    const way = along.clone().transformDirection(turning.matrixWorld);
    return (THREE.MathUtils.radToDeg(Math.atan2(-way.z, way.x)) + 360) % 360;
  };

  it('a servo’s arm is at its angle as on a protractor, from the right round to the left, either side of the board', () => {
    for (const far of [false, true]) {
      const look = far ? MODULE_VIEWS['servo-sg90'].far! : MODULE_VIEWS['servo-sg90'];
      const live = look.live!();
      const servo = new Servo();
      for (const angle of [90, 0, 45, 180]) {
        servo.angle = angle;
        expect(live.update(going(servo))).toBe(true);
        expect(heading(live, new THREE.Vector3(1, 0, 0), far)).toBeCloseTo(angle, 3);
        expect(live.update(going(servo))).toBe(false);
      }
      // It stays there with the power off.
      expect(live.update(going(null))).toBe(false);
      live.dispose();
    }
  });

  it('a motor’s fan turns the way the motor does at any speed, and is a blur when it’s fast', () => {
    const live = MODULE_VIEWS['motor-dc'].live!();
    const [blades, disc] = live.object.children;
    const motor = new Motor();
    live.update(going(motor));
    /** Runs it at `turns` a second for a while at 60 pictures a second; how far it was drawn turned, clockwise. */
    const spin = (turns: number): number => {
      let sum = 0;
      for (let i = 0; i < 30; i++) {
        const from = blades.rotation.z;
        motor.speed = turns * 2 * Math.PI;
        motor.turns += turns / 60;
        live.update(going(motor));
        const step = Math.sin(from - blades.rotation.z);
        expect(Math.abs(step)).toBeLessThan(0.5);
        sum += step;
      }
      return sum;
    };
    expect(spin(1)).toBeCloseTo(Math.PI, 1);
    expect(disc.visible).toBe(false);
    for (const fast of [15, 30, 60, 149.7]) expect(spin(fast)).toBeGreaterThan(1);
    expect(disc.visible).toBe(true);
    expect(spin(-60)).toBeLessThan(-1);
    motor.speed = 0;
    live.update(going(motor));
    expect(disc.visible).toBe(false);
    expect(live.update(going(motor))).toBe(false);
    live.dispose();
  });

  it('a stepper’s pointer starts pointing away from you and goes clockwise, and its LEDs are as bright as they’re on', () => {
    for (const far of [false, true]) {
      const look = far ? MODULE_VIEWS['stepper-28byj48'].far! : MODULE_VIEWS['stepper-28byj48'];
      const live = look.live!();
      const stepper = new Stepper();
      stepper.volts = 5;
      live.update(going(stepper));
      const pointer = new THREE.Vector3(0, 0, -1);
      expect(heading(live, pointer, far)).toBeCloseTo(90, 3);
      // A quarter turn.
      stepper.place = (512 * 2 * Math.PI) / 4;
      expect(live.update(going(stepper))).toBe(true);
      expect(heading(live, pointer, far) % 360).toBeCloseTo(0, 3);
      const levels = (): number[] => live.leds!().map((led) => led.level);
      // Two coils at a time, fast: each is on half the time.
      let now = 0;
      for (let step = 0; step < 32; step++) {
        stepper.run((now += 0.002));
        stepper.switch([3, 6, 12, 9][step % 4], now);
      }
      live.update(going(stepper));
      for (const level of levels()) expect(level).toBeCloseTo(0.5, 1);
      // Then held: those two are on, as bright as can be, and the others are off.
      live.update(going(stepper));
      expect(levels()).toEqual([1, 0, 0, 1]);
      live.update(going(null));
      expect(levels()).toEqual([0, 0, 0, 0]);
      live.dispose();
    }
  });
});

it('an RFID reader’s card and fob are held to it by clicking them, and taken away again', () => {
  const reader = def('rfid-rc522');
  for (const row of ['a', 'j']) {
    const { at, facing } = lying(reader, row, 30, [board()]);
    const [aerial, , , ...both] = moduleObstacles(reader, at, facing);
    const clicked = (o: Obstacle, held: number): Record<string, number> | null => {
      const over = new THREE.Vector3((o.minX + o.maxX) / 2, 200, (o.minZ + o.maxZ) / 2);
      const name = moduleControlAt(reader, at, new THREE.Ray(over, new THREE.Vector3(0, -1, 0)), facing, { held });
      return name === null ? null : controlSets(reader, name);
    };
    (['card', 'fob'] as const).forEach((name, i) => {
      expect(clicked(both[i], HELD.nothing), `${row}: ${name}`).toEqual({ held: HELD[name] });
      // Held to it, it's no longer where it lay.
      expect(clicked(both[i], HELD[name]), `${row}: ${name}, held`).toBeNull();
      expect(clicked(aerial, HELD[name]), `${row}: the aerial, ${name} held`).toEqual({ held: HELD.nothing });
    });
    expect(clicked(aerial, HELD.nothing), `${row}: the aerial`).toBeNull();
  }
});
