import { describe, expect, it } from 'vitest';
import { PITCH } from '../src/engine/breadboard';
import { dress, LANE, type Block, type Dressed, type Point } from '../src/view/harness';

/** A hole on a board, counted in pitches. */
const at = (x: number, z: number): Point => ({ x: x * PITCH, z: z * PITCH });
const wires = (...paths: Point[][]): { path: Point[] }[] => paths.map((path) => ({ path }));
const dressed = (
  paths: Point[][],
  blocks: Block[] = [],
  posts: { x: number; z: number; r: number }[] = [],
): Dressed[] => dress(wires(...paths), blocks, posts).map((d) => d!);
const pieces = (d: Dressed): [Point, Point][] => d.points.slice(1).map((q, i) => [d.points[i], q]);
/** How far off the nearest of the eight ways (along, across and at 45 degrees) a piece runs, in degrees. */
const offWay = ([p, q]: [Point, Point]): number => {
  const a = (Math.atan2(q.z - p.z, q.x - p.x) * 180) / Math.PI;
  return Math.abs(a - Math.round(a / 45) * 45);
};
/** How far a wire turns from one piece to the next, in degrees. */
const offTurn = ([a, b]: [Point, Point], [c, d]: [Point, Point]): number => {
  const t = Math.atan2(d.z - c.z, d.x - c.x) - Math.atan2(b.z - a.z, b.x - a.x);
  return Math.abs((Math.atan2(Math.sin(t), Math.cos(t)) * 180) / Math.PI);
};
/** Its longest piece along the board. */
const lane = (d: Dressed): number =>
  pieces(d)
    .filter(([p, q]) => Math.abs(p.z - q.z) < 1e-6)
    .sort((a, b) => Math.abs(b[1].x - b[0].x) - Math.abs(a[1].x - a[0].x))[0][0].z;
/** How many times two wires cross, seen from above. */
const crossings = (a: Dressed, b: Dressed): number => {
  const side = (p: Point, q: Point, r: Point): number => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  let n = 0;
  for (const [p, q] of pieces(a))
    for (const [r, s] of pieces(b))
      if (side(p, q, r) * side(p, q, s) < -1e-9 && side(r, s, p) * side(r, s, q) < -1e-9) n++;
  return n;
};

describe('dressing wires', () => {
  it('puts a wire with bends all along, across or at 45 degrees, and keeps its ends in their holes', () => {
    const path = [at(0, 0), at(3, 0.4), at(14, 0.9), at(15, 8), at(22, 12)];
    const [d] = dressed([path]);
    for (const p of pieces(d)) expect(offWay(p)).toBeLessThan(0.01);
    expect(d.points[0]).toEqual(path[0]);
    expect(d.points[d.points.length - 1]).toEqual(path[4]);
  });

  it('leaves a short wire straight from hole to hole, whatever its slant', () => {
    expect(dressed([[at(0, 0), at(2, 3)]])[0].points).toEqual([at(0, 0), at(2, 3)]);
    expect(dressed([[at(0, 0), at(0, 4)]])[0].points).toEqual([at(0, 0), at(0, 4)]);
  });

  it('gives wires drawn along one line a lane each, side by side', () => {
    const list = dressed([0, 1, 2, 3].map((k) => [at(k, -4), at(k, 0), at(20 + k, 0), at(20 + k, 4)]));
    const lanes = list.map(lane).sort((a, b) => a - b);
    for (let k = 1; k < 4; k++) expect(lanes[k] - lanes[k - 1]).toBeCloseTo(LANE, 6);
  });

  it('keeps a bundle in order round its corners, so none of its wires cross', () => {
    // Up to a line, along it and away again: whichever was put down first, each nests in the next.
    const paths = [0, 1, 2, 3].map((k) => [at(k, -6), at(k, 0), at(20 - k, 0), at(20 - k, -6)]);
    for (const list of [dressed(paths), dressed([...paths].reverse())])
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) expect(crossings(list[i], list[j])).toBe(0);
  });

  it('turns each wire of a bundle wider than the one inside it by as much as they are apart', () => {
    const list = dressed([0, 1, 2].map((k) => [at(k / 3, -8), at(k / 3, 0), at(20, k / 3)]));
    // At its square corner, not the shallow ones where it steps from a hole to its lane.
    const square = (d: Dressed): number =>
      d.radii[
        pieces(d).findIndex(
          ([p, q], i, all) => i > 0 && offTurn(all[i - 1], [p, q]) > 80, // the piece out of the corner
        )
      ];
    const radii = list.map(square).sort((a, b) => a - b);
    expect(radii[1] - radii[0]).toBeCloseTo(LANE, 1);
    expect(radii[2] - radii[1]).toBeCloseTo(LANE, 1);
  });

  it('keeps off other wires’ holes, parts and their legs', () => {
    const [long] = dressed([
      [at(0, 0), at(20, 0)],
      [at(10, 0), at(10, 5)],
    ]);
    expect(Math.abs(lane(long))).toBeCloseTo(LANE, 6);
    const [round] = dressed([[at(0, 0), at(20, 0)]], [], [{ ...at(9, 0), r: 0.25 }]);
    expect(Math.abs(lane(round))).toBeCloseTo(LANE, 6);
    const box = { minX: 5 * PITCH, maxX: 15 * PITCH, minZ: -0.5, maxZ: 8 * PITCH };
    const [beside] = dressed([[at(0, 0), at(20, 0)]], [box]);
    expect(lane(beside)).toBeLessThan(-0.9);
  });

  it('lays a wire drawn out and back again beside itself', () => {
    const [d] = dressed([[at(0, 0), at(20, 0.3), at(2, 0.4), at(2, 6)]]);
    const along = pieces(d).filter(([p, q]) => Math.abs(q.x - p.x) > 10 * PITCH);
    expect(along).toHaveLength(2);
    expect(Math.abs(along[1][0].z - along[0][0].z)).toBeGreaterThan(LANE - 1e-6);
  });

  it('copes with anything drawn: ends in their holes, no wire far from where it was drawn', () => {
    let seed = 11;
    const random = (n: number): number => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n);
    for (let round = 0; round < 60; round++) {
      const paths = Array.from({ length: 1 + random(24) }, () =>
        Array.from({ length: 2 + random(4) }, (_, k) =>
          k ? at(random(40) + random(3) / 3, random(24) + random(3) / 3) : at(random(40), random(24)),
        ),
      );
      const x = random(30) * PITCH;
      const box = { minX: x, maxX: x + 8 * PITCH, minZ: 9 * PITCH, maxZ: 12 * PITCH };
      dress(wires(...paths), [box], [{ ...at(random(40), random(24)), r: 0.25 }]).forEach((d, i) => {
        const path = paths[i].filter(
          (p, k) => !k || Math.hypot(p.x - paths[i][k - 1].x, p.z - paths[i][k - 1].z) > 0.05,
        );
        if (path.length < 2) return;
        expect(d!.points[0]).toEqual(path[0]);
        expect(d!.points[d!.points.length - 1]).toEqual(path[path.length - 1]);
        const far = 12 * PITCH;
        for (const p of d!.points) {
          expect(p.x).toBeGreaterThan(Math.min(...path.map((q) => q.x)) - far);
          expect(p.x).toBeLessThan(Math.max(...path.map((q) => q.x)) + far);
          expect(p.z).toBeGreaterThan(Math.min(...path.map((q) => q.z)) - far);
          expect(p.z).toBeLessThan(Math.max(...path.map((q) => q.z)) + far);
        }
        // It never turns straight back on itself, unless it was drawn that way.
        if (path.some((_, k) => k > 1 && offTurn([path[k - 2], path[k - 1]], [path[k - 1], path[k]]) > 150)) return;
        const list = pieces(d!).filter(([p, q]) => Math.hypot(q.x - p.x, q.z - p.z) > 0.05);
        for (let k = 1; k < list.length; k++) expect(offTurn(list[k - 1], list[k])).toBeLessThan(150);
      });
    }
  });

  it('dresses the same wires the same way every time', () => {
    const paths = Array.from({ length: 12 }, (_, k) => [at(k, 0), at(k, 4), at(24 - k, 4 + (k % 3)), at(24 - k, 9)]);
    expect(dressed(paths)).toEqual(dressed(paths));
  });
});
