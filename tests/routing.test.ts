import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { benchDoc } from '../src/app/bench';
import { BOARD_HEIGHT as H, boardSpec, PITCH } from '../src/engine/breadboard';
import { PARTS } from '../src/engine/parts';
import { partObstacles } from '../src/view/components';
import { CLASSIC_BASE_HEIGHT, ClassicRouter } from '../src/view/classic-routing';
import {
  BASE_HEIGHT,
  boxObstacle,
  heightAt,
  PACK,
  Router,
  STACK,
  WIRE_RADIUS,
  type Obstacle,
  type Route,
  type RouteInput,
} from '../src/view/routing';

/** A hole on a board, counted in pitches. */
const at = (x: number, z: number): THREE.Vector3 => new THREE.Vector3(x * PITCH, H, z * PITCH);
const wire = (...path: THREE.Vector3[]): RouteInput => ({ path });
/** How far apart up and down two wires are at each place their middle lines cross. */
const gapsBetween = (a: Route, b: Route): number[] => {
  const out: number[] = [];
  const p = a.plan;
  const q = b.plan;
  if (p.minX > q.maxX || q.minX > p.maxX || p.minZ > q.maxZ || q.minZ > p.maxZ) return out;
  for (let i = 1; i < p.x.length; i++) {
    const ax = p.x[i - 1];
    const az = p.z[i - 1];
    if (ax < q.minX - 1 || ax > q.maxX + 1 || az < q.minZ - 1 || az > q.maxZ + 1) continue;
    const ux = p.x[i] - ax;
    const uz = p.z[i] - az;
    for (let j = 1; j < q.x.length; j++) {
      const bx = q.x[j - 1];
      const bz = q.z[j - 1];
      if (Math.abs(ax - bx) > 1 || Math.abs(az - bz) > 1) continue;
      const vx = q.x[j] - bx;
      const vz = q.z[j] - bz;
      const d = ux * vz - uz * vx;
      // Running along each other isn't crossing: with no room side by side, they may share a lane.
      if (Math.abs(d) < 0.3 * Math.hypot(ux, uz) * Math.hypot(vx, vz)) continue;
      const t = ((bx - ax) * vz - (bz - az) * vx) / d;
      const s = ((bx - ax) * uz - (bz - az) * ux) / d;
      if (t < 0 || t > 1 || s < 0 || s > 1) continue;
      const ha = a.heights[i - 1] + (a.heights[i] - a.heights[i - 1]) * t;
      const hb = b.heights[j - 1] + (b.heights[j] - b.heights[j - 1]) * s;
      out.push(Math.abs(ha - hb));
    }
  }
  return out;
};
const route = (wires: RouteInput[], obstacles: Obstacle[] = []): Route[] => new Router().route(wires, obstacles);
const highest = (r: Route): number => Math.max(...r.heights);
const flat = (r: Route): void => {
  expect(highest(r)).toBeCloseTo(BASE_HEIGHT, 6);
  expect(Math.min(...r.heights)).toBeCloseTo(BASE_HEIGHT, 6);
};
/** Which way it runs at its point `k`, seen from above. */
const heading = (r: Route, k: number): THREE.Vector3 => {
  const i = Math.min(k, r.plan.x.length - 2);
  return new THREE.Vector3(r.plan.x[i + 1] - r.plan.x[i], 0, r.plan.z[i + 1] - r.plan.z[i]).normalize();
};
/** Its height at a point on the board it passes over. */
const heightOver = (r: Route, p: THREE.Vector3): number => {
  let best = 0;
  for (let i = 1; i < r.plan.x.length; i++) {
    if (Math.hypot(r.plan.x[i] - p.x, r.plan.z[i] - p.z) < Math.hypot(r.plan.x[best] - p.x, r.plan.z[best] - p.z))
      best = i;
  }
  return r.heights[best];
};

describe('wire routing', () => {
  it('lays a wire flat when nothing is in its way, bends and all', () => {
    const [r] = route([wire(at(0, 0), at(10, 0), at(10, 6), at(20, 6))]);
    flat(r);
  });

  it('hops the later wire over the earlier one only where they cross', () => {
    const [first, second] = route([wire(at(0, 0), at(20, 0)), wire(at(10, -8), at(10, 8))]);
    flat(first);
    // Its nearest sampled point may be a hair to one side of the other wire, where it hugs it round.
    expect(heightOver(second, at(10, 0))).toBeGreaterThanOrEqual(BASE_HEIGHT + STACK - 0.05);
    expect(heightAt(second, 0)).toBeCloseTo(BASE_HEIGHT, 6);
    expect(heightAt(second, second.plan.length)).toBeCloseTo(BASE_HEIGHT, 6);
    // It's back down on the board well before its ends.
    expect(heightOver(second, at(10, -4))).toBeCloseTo(BASE_HEIGHT, 6);
    expect(heightOver(second, at(10, 4))).toBeCloseTo(BASE_HEIGHT, 6);
  });

  it('takes a wire round a hole that another comes up out of, whichever went down first', () => {
    for (const longFirst of [true, false]) {
      const long = wire(at(0, 0), at(20, 0));
      const short = wire(at(10, 0), at(10, 6));
      const routes = route(longFirst ? [long, short] : [short, long]);
      const [l, s] = longFirst ? routes : routes.reverse();
      flat(s);
      flat(l);
      // It steps one lane aside, away from the way the short one goes, and back to its own holes.
      const off = Array.from(l.plan.z);
      expect(Math.min(...off)).toBeCloseTo(-PACK, 3);
      expect(Math.max(...off)).toBeCloseTo(0, 6);
      expect([off[0], off[off.length - 1]]).toEqual([0, 0]);
    }
  });

  it('stacks no wire high, however tangled, and lays next to none through another where they cross', () => {
    let seed = 5;
    const random = (n: number): number => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n);
    const high: number[] = [];
    let crossed = 0;
    let through = 0;
    for (let round = 0; round < 17; round++) {
      const taken = new Set<string>();
      const hole = (): THREE.Vector3 => {
        for (;;) {
          const [x, z] = [random(24), random(16)];
          if (!taken.has(`${x},${z}`)) {
            taken.add(`${x},${z}`);
            return at(x, z);
          }
        }
      };
      const list = Array.from({ length: 24 }, () =>
        random(2) ? wire(hole(), hole()) : wire(hole(), at(random(24), random(16)), hole()),
      );
      const routes = route(list);
      high.push(...routes.map(highest).filter((h) => h > BASE_HEIGHT + 6 * STACK));
      for (let i = 0; i < routes.length; i++)
        for (let j = i + 1; j < routes.length; j++) {
          const gaps = gapsBetween(routes[i], routes[j]);
          crossed += gaps.length;
          through += gaps.filter((g) => g < 2 * WIRE_RADIUS - 0.12).length;
        }
    }
    expect(high).toEqual([]);
    // Holes so close that there's no way for each to be over the next are rare, even here.
    expect(crossed).toBeGreaterThan(500);
    expect(through / crossed).toBeLessThan(0.005);
  }, 20_000);

  it('keeps the other wires as they are while one of them is dragged, and settles them when it is let go', () => {
    const router = new Router();
    const bundle = [0, 1, 2, 3].map((k) => wire(at(k, -4), at(k, 0), at(20 + k, 0), at(20 + k, 4)));
    const before = router.route(bundle, []);
    const moved = (z: number, loose: boolean): RouteInput[] =>
      bundle.map((w, k) => (k === 1 ? { ...wire(at(1, -4), at(1, z), at(21, z), at(21, 4)), loose } : w));
    for (const z of [0.4, 1, 1.7]) {
      const during = router.route(moved(z, true), []);
      for (const k of [0, 2, 3]) expect(during[k].plan).toBe(before[k].plan);
    }
    const after = router.route(moved(-2, false), []);
    expect(after.map((r) => Array.from(r.plan.z))).toEqual(
      new Router().route(moved(-2, false), []).map((r) => Array.from(r.plan.z)),
    );
  });

  it('carries a wire still being drawn over the one its loose end is above', () => {
    const [placed, drawing] = route([wire(at(0, 0), at(20, 0)), { path: [at(10, 6), at(10, 0)], open: true }]);
    flat(placed);
    expect(heightAt(drawing, drawing.plan.length)).toBeGreaterThanOrEqual(BASE_HEIGHT + STACK - 1e-6);
  });

  it('keeps a wire flat beside an LED, under the edge of its lens', () => {
    const led = partObstacles(PARTS['led-red'], [at(10, 1), at(11, 1)], { value: 5 });
    const [r] = route([wire(at(0, 0), at(20, 0))], led);
    flat(r);
  });

  it('takes a wire drawn through an LED round its legs and under its lens, not over it', () => {
    for (const pins of [
      [at(10, 0), at(11, 0)],
      // Legs bent out to holes four apart, as in a row of LEDs to a rail.
      [at(10, 0), at(10, 4)],
    ]) {
      const led = partObstacles(PARTS['led-red'], pins, { value: 5 });
      const along = pins[0].x === pins[1].x;
      const [r] = route([along ? wire(at(10, -6), at(10, 10)) : wire(at(0, 0), at(30, 0))], led);
      flat(r);
      // Beside each leg, touching it but not through it.
      for (const p of pins) {
        let d = Infinity;
        for (let k = 0; k < r.plan.x.length; k++) d = Math.min(d, Math.hypot(r.plan.x[k] - p.x, r.plan.z[k] - p.z));
        expect(d).toBeGreaterThan(WIRE_RADIUS + 0.2);
      }
    }
  });

  it('lays wires drawn along one line side by side, touching, not on top of each other', () => {
    // Four wires drawn along one row, out of holes a row apart, and into holes a row apart.
    const wires = [0, 1, 2, 3].map((k) => wire(at(0, k), at(4, 0), at(24, 0), at(28, k)));
    const routes = route(wires);
    for (const r of routes) flat(r);
    const middle = routes.map((r) => r.plan.z[Math.round(r.plan.x.length / 2)]).sort((a, b) => a - b);
    for (let k = 1; k < middle.length; k++) {
      expect(middle[k] - middle[k - 1]).toBeGreaterThan(PACK - 0.1);
      expect(middle[k] - middle[k - 1]).toBeLessThan(PACK + 0.1);
    }
    // Their bends are drawn where the wires are.
    for (const r of routes) expect(r.marks).toHaveLength(4);
  });

  it('carries a bus up and down the board over one along it, all at one height, whichever went down first', () => {
    const up = [0, 1, 2, 3, 4, 5].map((k) => wire(at(k, -6), at(k, 6)));
    const along = [0, 1, 2, 3, 4, 5].map((k) => wire(at(-6, k * 0.5 - 1.5), at(12, k * 0.5 - 1.5)));
    for (const upFirst of [true, false]) {
      const routes = route(upFirst ? [...up, ...along] : [...along, ...up]);
      const [over, under] = upFirst ? [routes.slice(0, 6), routes.slice(6)] : [routes.slice(6), routes.slice(0, 6)];
      for (const r of under) flat(r);
      for (const r of over) {
        expect(highest(r)).toBeGreaterThanOrEqual(BASE_HEIGHT + STACK - 0.05);
        expect(highest(r)).toBeLessThan(BASE_HEIGHT + STACK + 0.05);
      }
    }
  });

  it('passes a wire under one already held up over a part, rather than over it', () => {
    // A wire over something tall that it can't get round, and one crossing it just beside that,
    // where the first is still well up in the air.
    const wall = boxObstacle(9 * PITCH, 11 * PITCH, -9 * PITCH, 9 * PITCH, H + 9);
    const [over, under] = route([wire(at(0, 0), at(20, 0)), wire(at(12, -6), at(12, 6))], [wall]);
    expect(heightOver(over, at(12, 0))).toBeGreaterThan(BASE_HEIGHT + 2 * STACK);
    flat(under);
  });

  it('lets wires under a capacitor up on bent legs, and takes them round one standing on the board', () => {
    const cap = PARTS['cap-electrolytic'];
    const raised = partObstacles(cap, [at(10, 1), at(13, 1)], { value: 10e-6 });
    const standing = partObstacles(cap, [at(10, 1), at(11, 1)], { value: 10e-6 });
    flat(route([wire(at(0, 0.5), at(20, 0.5))], raised)[0]);
    const [round] = route([wire(at(0, 1.5), at(20, 1.5))], standing);
    flat(round);
    for (const o of standing)
      round.plan.x.forEach((x, k) => expect(o.distance(x, round.plan.z[k])).toBeGreaterThan(WIRE_RADIUS));
  });

  it('runs a wire under a Nano between its headers, and over it across them', () => {
    const pins = Array.from({ length: 30 }, (_, i) => (i < 15 ? at(i - 7, 3) : at(7 - (i - 15), -3)));
    const nano = partObstacles(PARTS['nano'], pins);
    flat(route([wire(at(-12, 0), at(12, 0))], nano)[0]);
    const [across] = route([wire(at(0, -12), at(0, 12))], nano);
    expect(heightOver(across, at(0, 0))).toBeGreaterThan(H + 4.1 + WIRE_RADIUS);
    expect(heightAt(across, 0)).toBeCloseTo(BASE_HEIGHT, 6);
  });

  it('hops over a chip it crosses and lies flat beside one', () => {
    const pins = [
      ...Array.from({ length: 7 }, (_, i) => at(i, 1.5)),
      ...Array.from({ length: 7 }, (_, i) => at(6 - i, -1.5)),
    ];
    const chip = partObstacles(PARTS['74LS00'], pins);
    const [across] = route([wire(at(3, -6), at(3, 6))], chip);
    expect(heightOver(across, at(3, 0))).toBeGreaterThan(H + 3.9 + WIRE_RADIUS);
    expect(heightAt(across, 0)).toBeCloseTo(BASE_HEIGHT, 6);
    flat(route([wire(at(-2, 2.5), at(10, 2.5))], chip)[0]);
  });

  // The benchmark is a stress test: dense fan-outs, and wires laid along each other on one row,
  // where wires going over each other in a loop can't all be stacked cleanly. A few may still touch.
  it('routes the 8-bit-scale benchmark quickly, with hardly any wires touching and no tall stacks', () => {
    const doc = benchDoc();
    const boards = new Map(doc.boards.map((b) => [b.id, b]));
    const world = (r: { board: string; hole: string }): THREE.Vector3 => {
      const b = boards.get(r.board)!;
      const hole = boardSpec(b.type).hole(r.hole)!;
      return new THREE.Vector3(b.x + hole.x, H, b.z + hole.z);
    };
    const obstacles = doc.parts.flatMap((p) => {
      const pins = p.pins.map(world);
      return partObstacles(PARTS[p.def], pins, {
        value: p.value,
        state: p.state,
        facing: p.pins[0]?.hole === 'T+1' ? -1 : 1,
      });
    });
    const wires = doc.wires.map((w) =>
      wire(world(w.a), ...(w.points ?? []).map((p) => new THREE.Vector3(p.x, H, p.z)), world(w.b)),
    );
    const router = new Router();
    let t = performance.now();
    const routes = router.route(wires, obstacles);
    const firstMs = performance.now() - t;
    // Routing again with nothing changed, as happens on every edit elsewhere: the middle of several runs.
    const again: number[] = [];
    for (let k = 0; k < 9; k++) {
      t = performance.now();
      router.route(wires, obstacles);
      again.push(performance.now() - t);
    }
    const againMs = again.sort((a, b) => a - b)[4];
    console.log(
      `routing ${wires.length} wires: ${firstMs.toFixed(1)} ms, again ${againMs.toFixed(1)} ms; ${routes.filter((r) => highest(r) > BASE_HEIGHT + 1e-6).length} hop`,
    );

    const clashes: string[] = [];
    for (let i = 0; i < routes.length; i++) {
      for (let j = i + 1; j < routes.length; j++) {
        const a = routes[i];
        const b = routes[j];
        if (
          a.plan.minX > b.plan.maxX + 2 ||
          b.plan.minX > a.plan.maxX + 2 ||
          a.plan.minZ > b.plan.maxZ + 2 ||
          b.plan.minZ > a.plan.maxZ + 2
        )
          continue;
        for (let k = 0; k < a.plan.x.length; k++) {
          for (let m = 0; m < b.plan.x.length; m++) {
            const d = Math.hypot(a.plan.x[k] - b.plan.x[m], a.plan.z[k] - b.plan.z[m]);
            if (d >= 2 * WIRE_RADIUS) continue;
            // Wires laid along each other (the benchmark has some on the same row) can't both
            // come up out of holes under the other; only crossings are checked.
            if (Math.abs(heading(a, k).cross(heading(b, m)).y) < Math.sin((15 * Math.PI) / 180)) continue;
            if (Math.hypot(d, a.heights[k] - b.heights[m]) < 2 * WIRE_RADIUS - 0.05)
              clashes.push(`${doc.wires[i].id}/${doc.wires[j].id}`);
          }
        }
      }
    }
    expect(new Set(clashes).size).toBeLessThanOrEqual(2 * doc.boards.length);
    // In mm, not wire thicknesses: the highest wire is lifted by a part it crosses (20.9 mm at the
    // old 0.78 mm radius, 20.8 at 0.66), so it barely changes with how thick wires are.
    expect(Math.max(...routes.map(highest))).toBeLessThan(21.1);
    expect(firstMs).toBeLessThan(1500);
    expect(againMs).toBeLessThan(25);
    // Its all-pairs clash check is slow beside other test files; the routing itself is timed above.
  }, 20_000);

  it('lays wires out each on its own in the Classic style, a wire over a wire it crosses', () => {
    const [first, second] = new ClassicRouter().route([wire(at(0, 0), at(20, 0)), wire(at(10, -8), at(10, 8))], []);
    expect(Math.max(...first.heights)).toBeCloseTo(CLASSIC_BASE_HEIGHT, 6);
    expect(Math.max(...second.heights)).toBeGreaterThan(CLASSIC_BASE_HEIGHT + 0.9);
  });
});
