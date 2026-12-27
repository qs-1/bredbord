import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BOARD_HEIGHT as H } from '../src/engine/breadboard';
import { METER_SIZE, meterTerminalPos } from '../src/engine/meter';
import { Leads, type Area } from '../src/view/leads';
import { meterObstacles } from '../src/view/meter';
import { boxObstacle, Router, WIRE_RADIUS } from '../src/view/routing';
import { wireShape } from '../src/view/wires';

const board = (x: number, z: number) => new THREE.Vector3(x, H, z);
const post = (x: number, z: number, y = 24) => new THREE.Vector3(x, y, z);
const onBench = (
  ends: readonly (readonly THREE.Vector3[])[],
  obstacles: ReturnType<typeof boxObstacle>[] = [],
  boards: Area[] = [],
) =>
  new Leads().route(
    ends.map((path) => ({ path })),
    { obstacles, boards, jumpers: [] },
  );
const routed = (a: THREE.Vector3, b: THREE.Vector3, obstacles: ReturnType<typeof boxObstacle>[] = []) =>
  onBench([[a, b]], obstacles)[0];

/** Points close together all along a wire. */
const along = (line: readonly THREE.Vector3[]): THREE.Vector3[] =>
  line.slice(1).flatMap((q, i) => {
    const n = Math.max(1, Math.ceil(line[i].distanceTo(q)));
    return Array.from({ length: n + 1 }, (_, k) => line[i].clone().lerp(q, k / n));
  });

const expectPoint = (actual: THREE.Vector3, expected: THREE.Vector3): void => {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.z).toBeCloseTo(expected.z, 6);
};

describe('bench leads', () => {
  it('renders a board-to-post cable in its original direction without a U-turn', () => {
    const a = board(0, 0);
    const b = post(120, 0);
    const shape = wireShape(a, b, [], routed(a, b));
    expect(shape.bareA).toHaveLength(2);
    expect(shape.bareB).toHaveLength(0);
    expectPoint(shape.insulation.at(-1)!, b);
    expectPoint(shape.bareA.at(-1)!, new THREE.Vector3(a.x, H - 3.2, a.z));
    // A direct run should not reverse beyond either endpoint in the desk plane.
    for (const p of shape.insulation) {
      expect(p.x).toBeGreaterThanOrEqual(-1e-6);
      expect(p.x).toBeLessThanOrEqual(120 + 1e-6);
    }
  });

  it('keeps the one stripped end on the breadboard for a post-to-board cable', () => {
    const a = post(0, 0);
    const b = board(120, 0);
    const shape = wireShape(a, b, [], routed(a, b));
    expect(shape.bareA).toHaveLength(0);
    expect(shape.bareB).toHaveLength(2);
    expectPoint(shape.insulation[0], a);
    expectPoint(shape.bareB.at(-1)!, new THREE.Vector3(b.x, H - 3.2, b.z));
  });

  it('draws a post-to-post cable fully insulated, lying on the desk between them', () => {
    const a = post(0, 0, 20);
    const b = post(120, 0, 27);
    const shape = wireShape(a, b, [], routed(a, b));
    expect(shape.bareA).toHaveLength(0);
    expect(shape.bareB).toHaveLength(0);
    expectPoint(shape.insulation[0], a);
    expectPoint(shape.insulation.at(-1)!, b);
    expect(Math.min(...shape.insulation.map((p) => p.y))).toBeGreaterThanOrEqual(WIRE_RADIUS);
    expect(shape.insulation.some((p) => p.y < 1)).toBe(true);
  });

  const instrument = { minX: 45, maxX: 75, minZ: -40, maxZ: 60 };
  const box = boxObstacle(instrument.minX, instrument.maxX, instrument.minZ, instrument.maxZ, 58, 0);

  it('goes round an instrument in its way, not over it', () => {
    const a = post(0, 0, 20);
    const b = post(120, 0, 20);
    const { insulation } = wireShape(a, b, [], routed(a, b, [box]));
    expect(Math.max(...insulation.map((p) => p.y))).toBeLessThan(21);
    for (const p of along(insulation)) expect(box.distance(p.x, p.z)).toBeGreaterThan(WIRE_RADIUS);
  });

  it('goes over an instrument its hole is behind the edge of, as there is no way round', () => {
    const a = post(0, 0, 20);
    const b = board(60, 0);
    const { insulation } = wireShape(a, b, [], routed(a, b, [box]));
    expect(Math.max(...insulation.map((p) => p.y))).toBeGreaterThan(58 + WIRE_RADIUS);
  });

  it('climbs onto a board and comes down into its hole from above', () => {
    const a = post(0, -130, 18);
    const b = board(40, 0);
    const area = { minX: -80, maxX: 80, minZ: -27, maxZ: 27 };
    const points = along(wireShape(a, b, [], onBench([[a, b]], [], [area])[0]).insulation);
    const over = points.filter((p) => p.z > area.minZ && Math.hypot(p.x - b.x, p.z - b.z) > 4);
    expect(over.length).toBeGreaterThan(0);
    for (const p of over) expect(p.y).toBeGreaterThan(H + 4);
    expect(points.some((p) => p.z < area.minZ - 15 && p.y < 2)).toBe(true);
  });

  it('puts leads round the same corner side by side', () => {
    const ends = [
      [post(0, 0, 20), post(130, 0, 20)],
      [post(-12, 0, 20), post(142, 0, 20)],
    ];
    const [p, q] = onBench(ends, [box]);
    // Along the instrument, where both have straightened out.
    const at = (r: typeof p): number => {
      let best = 0;
      r.plan.x.forEach((x, i) => {
        if (Math.abs(x - 60) < Math.abs(r.plan.x[best] - 60)) best = i;
      });
      return r.plan.z[best];
    };
    expect(Math.abs(at(p) - at(q))).toBeGreaterThan(2 * WIRE_RADIUS);
  });

  it('keeps the leads laid before one being drawn as they were', () => {
    const leads = new Leads();
    const desk = { obstacles: [box], boards: [], jumpers: [] };
    const settled = { path: [post(0, 0, 20), post(120, 0, 20)] };
    const [before] = leads.route([settled], desk);
    const [after, drawn] = leads.route([settled, { path: [post(-20, 0), board(30, 90)], open: true }], desk);
    expect(after).toBe(before);
    expect(leads.route([settled, { path: [post(-20, 0), board(31, 90)], open: true }], desk)[1]).not.toBe(drawn);
    expect(leads.route([settled], { ...desk, obstacles: [] })[0]).not.toBe(before);
  });

  it('goes over the jumpers on the board', () => {
    // Up over a part, higher than a lead hangs by itself.
    const part = boxObstacle(15, 25, -4, 4, H + 6);
    const [jumper] = new Router().route([{ path: [board(20, -20), board(20, 20)] }], [part]);
    const a = post(-80, 0, 18);
    const area = { minX: -10, maxX: 80, minZ: -27, maxZ: 27 };
    const [lead] = new Leads().route([{ path: [a, board(50, 0)] }], {
      obstacles: [],
      boards: [area],
      jumpers: [jumper],
    });
    const over = [...lead.plan.x.keys()].filter((i) => Math.abs(lead.plan.x[i] - 20) < WIRE_RADIUS);
    expect(over).not.toEqual([]);
    for (const i of over) expect(lead.heights[i]).toBeGreaterThan(Math.max(...jumper.heights) + 2 * WIRE_RADIUS);
  });

  it('leaves a post forwards without doubling back into a hook', () => {
    // A hole off to the side, level with the socket: the cable must come out of the post and
    // curve away, never swing back towards the case it just left.
    const a = post(0, 0);
    const b = board(-120, 0);
    const shape = wireShape(a, b, [], routed(a, b));
    let left = false;
    for (const p of shape.insulation) {
      if (p.x < -20) break;
      if (p.z > 6) left = true;
      else if (left) expect(p.z).toBeGreaterThan(4);
    }
    expect(left).toBe(true);
  });

  /** How steep it gets anywhere, mm up or down for each along. */
  const steepest = ({ plan, heights }: ReturnType<typeof routed>): number =>
    Math.max(...Array.from(heights.slice(1), (h, i) => Math.abs(h - heights[i]) / plan.step));

  it.each(['A', 'mA', 'COM', 'V'] as const)(
    'hangs down off the multimeter from %s, with no step on the way',
    (jack) => {
      const { x, y, z } = METER_SIZE;
      const box = new THREE.Box3(new THREE.Vector3(-x / 2, 0, -z / 2), new THREE.Vector3(x / 2, y, z / 2));
      const at = meterTerminalPos({ x: 0, z: 0 }, jack);
      const a = new THREE.Vector3(at.x, at.y, at.z);
      for (const b of [board(120, 20), board(-20, 110), post(160, 60)]) {
        const lead = routed(a, b, meterObstacles(box, 0));
        expect(lead.heights[0]).toBeCloseTo(a.y, 6);
        const down = lead.heights.slice(0, Math.floor(lead.heights.length / 3));
        // It never has to go up over its own meter.
        down.forEach((h, i) => i && expect(h).toBeLessThan(down[i - 1] + 0.05));
        expect(steepest({ ...lead, heights: down })).toBeLessThan(1.5);
      }
    },
  );

  it('climbs over what stands right beside its post without a step', () => {
    const a = post(38, 0, 20);
    const b = board(60, 0);
    const lead = routed(a, b, [box]);
    expect(lead.heights[0]).toBeCloseTo(a.y, 6);
    expect(Math.max(...lead.heights)).toBeGreaterThan(58 + WIRE_RADIUS);
    const n = lead.heights.length;
    expect(steepest({ ...lead, heights: lead.heights.slice(0, Math.floor(n / 2)) })).toBeLessThan(5);
  });

  it('starts and ends right at its posts, whatever is beside them', () => {
    for (const [a, b] of [
      [post(0, 0, 18), post(120, 0, 24)],
      [post(20, 0, 16), post(100, 30, 16)],
      [post(41, 70, 20), post(60, 72, 27)],
    ]) {
      const { heights } = routed(a, b, [box]);
      expect(heights[0]).toBeCloseTo(a.y, 6);
      expect(heights.at(-1)).toBeCloseTo(b.y, 6);
    }
  });

  it('takes crossing leads one over the other instead of through each other', () => {
    // Two leads from neighbouring posts to holes in swapped order cross on their way.
    const ends = [
      [post(0, -40), board(60, 0)],
      [post(10, -40), board(50, 0)],
    ] as const;
    const routes = onBench(ends);
    const [p, q] = ends.map(([a, b], k) => wireShape(a, b, [], routes[k]).insulation);
    // The closest the two cables' centrelines come, sampled every 0.2 mm along one of them.
    const on = new THREE.Vector3();
    let closest = Infinity;
    for (let i = 0; i < p.length - 1; i++) {
      const n = Math.max(1, Math.ceil(p[i].distanceTo(p[i + 1]) / 0.2));
      for (let k = 0; k <= n; k++) {
        const x = p[i].clone().lerp(p[i + 1], k / n);
        for (let j = 0; j < q.length - 1; j++)
          closest = Math.min(closest, new THREE.Line3(q[j], q[j + 1]).closestPointToPoint(x, true, on).distanceTo(x));
      }
    }
    expect(closest).toBeGreaterThan(2 * WIRE_RADIUS - 0.05);
  });
});
