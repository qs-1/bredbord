import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import saved from '../src/app/examples/8-bit-computer.breadboard.json';
import keypad from '../src/app/examples/keypad-lock.breadboard.json';
import { BOARD_HEIGHT as H, specOf } from '../src/engine/breadboard';
import type { CircuitDoc, HoleRef } from '../src/engine/circuit';
import { PARTS } from '../src/engine/parts';
import { partObstacles } from '../src/view/components';
import { DressThread, type Dresser, type DressJob, type DressWorker } from '../src/view/dress-thread';
import { dress } from '../src/view/harness';
import { boxObstacle, Router, type Obstacle, type Route, type RouteInput } from '../src/view/routing';

/** A circuit's wires and what's in their way: the 8-bit computer's. */
function computer(circuit: unknown = saved): { wires: RouteInput[]; obstacles: Obstacle[] } {
  const doc = circuit as CircuitDoc;
  const boards = new Map(doc.boards.map((b) => [b.id, b]));
  const world = (r: HoleRef): THREE.Vector3 => {
    const b = boards.get(r.board)!;
    const hole = specOf(b).hole(r.hole)!;
    return new THREE.Vector3(b.x + hole.x, H, b.z + hole.z);
  };
  return {
    wires: doc.wires.map((w) => ({
      path: [world(w.a), ...(w.points ?? []).map((p) => new THREE.Vector3(p.x, H, p.z)), world(w.b)],
    })),
    obstacles: doc.parts.flatMap((p) => partObstacles(PARTS[p.def], p.pins.map(world), { value: p.value })),
  };
}

/** Dresses when told to, as another thread would in its own time. */
class Later implements Dresser {
  asked = 0;
  private job: (() => void) | null = null;
  dress(...[drawn, blocks, posts, done]: Parameters<Dresser['dress']>): void {
    this.asked++;
    this.job = () => done(dress(drawn, blocks, posts));
  }
  finish(): void {
    const { job } = this;
    this.job = null;
    job?.();
  }
}

/** Where each wire runs, seen from above. */
const lanes = (routes: readonly Route[]): string[] =>
  routes.map((r) => [...r.plan.x, ...r.plan.z].map((v) => v.toFixed(3)).join());

describe('dressing wires on another thread', () => {
  const { wires, obstacles } = computer();
  const less = wires.filter((_, i) => i !== 346);

  it('leaves every wire where it lies until then, and then puts them where they’d have gone', () => {
    const later = new Later();
    const again = vi.fn();
    const router = new Router(later, again);
    // A circuit just opened is laid out before it's seen.
    const first = router.route(less, obstacles);
    expect(later.asked).toBe(0);

    const added = router.route(wires, obstacles);
    expect(later.asked).toBe(1);
    expect(lanes(added.filter((_, i) => i !== 346))).toEqual(lanes(first));
    // Routed again meanwhile, as another wire being drawn has it, it isn't asked twice.
    router.route([...wires, { path: [wires[0].path[0], wires[9].path[0]], loose: true }], obstacles);
    expect(later.asked).toBe(1);

    expect(again).not.toHaveBeenCalled();
    later.finish();
    expect(again).toHaveBeenCalledTimes(1);
    expect(lanes(router.route(wires, obstacles))).toEqual(lanes(new Router().route(wires, obstacles)));
    expect(later.asked).toBe(1);

    // Undo and redo go back to lanes already worked out.
    expect(lanes(router.route(less, obstacles))).toEqual(lanes(first));
    router.route(wires, obstacles);
    expect(later.asked).toBe(1);
  }, 60_000);

  it('goes by the last change when there’s another before it’s done', () => {
    const later = new Later();
    const again = vi.fn();
    const router = new Router(later, again);
    router.route(wires, obstacles);
    const inTheWay = [...obstacles, boxObstacle(0, 20, 0, 8, H + 5)];
    router.route(less, obstacles);
    router.route(less, inTheWay);
    expect(later.asked).toBe(2);
    later.finish();
    expect(again).toHaveBeenCalledTimes(1);
    expect(lanes(router.route(less, inTheWay))).toEqual(lanes(new Router().route(less, inTheWay)));

    // Undone before it's done: nothing comes of it.
    router.route(less.slice(1), inTheWay);
    router.route(less, inTheWay);
    later.finish();
    expect(again).toHaveBeenCalledTimes(1);
  }, 60_000);
});

describe('the thread', () => {
  const drawn = (x: number): DressJob['drawn'] => [{ path: [new THREE.Vector3(0, H, 0), new THREE.Vector3(x, H, 0)] }];
  const worker = (): DressWorker & { sent: DressJob[] } => {
    const sent: DressJob[] = [];
    return {
      sent,
      postMessage: (job: DressJob) => void sent.push(job),
      terminate: vi.fn(),
      onmessage: null,
      onerror: null,
    };
  };
  const answer = (w: DressWorker, job: DressJob): void =>
    w.onmessage!.call(w as unknown as Worker, { data: dress(job.drawn, job.blocks, job.posts) } as MessageEvent);

  it('works out only the last of what it’s asked while busy', () => {
    const w = worker();
    const thread = new DressThread(() => w);
    const done = [vi.fn(), vi.fn(), vi.fn()];
    done.forEach((fn, i) => thread.dress(drawn(10 * (i + 1)), [], [], fn));
    expect(w.sent).toHaveLength(1);
    answer(w, w.sent[0]);
    expect(w.sent).toHaveLength(2);
    // Nothing but numbers goes over.
    expect(w.sent[1]).toEqual({
      drawn: [
        {
          path: [
            { x: 0, z: 0 },
            { x: 30, z: 0 },
          ],
        },
      ],
      blocks: [],
      posts: [],
    });
    answer(w, w.sent[1]);
    expect(done.map((fn) => fn.mock.calls.length)).toEqual([0, 0, 1]);
  });

  it('does it on the page where there’s no thread to be had, or it breaks', async () => {
    const want = dress(drawn(30), [], []);
    const none = vi.fn();
    new DressThread(() => {
      throw new Error('no workers here');
    }).dress(drawn(30), [], [], none);
    expect(none).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(none).toHaveBeenCalledWith(want);

    const w = worker();
    const broke = vi.fn();
    new DressThread(() => w).dress(drawn(30), [], [], broke);
    w.onerror!.call(w as unknown as Worker, {} as ErrorEvent);
    expect(broke).toHaveBeenCalledWith(want);
  });
});

it('leaves the other wires where they are when one just added is taken hold of', () => {
  const { wires, obstacles } = computer(keypad);
  let moves = 0;
  wires.forEach((wire, k) => {
    const others = wires.filter((_, i) => i !== k);
    const router = new Router();
    const without = lanes(router.route(others, obstacles));
    const added = lanes(router.route([...others, wire], obstacles)).slice(0, -1);
    const held = lanes(router.route([...others, { ...wire, loose: true }], obstacles)).slice(0, -1);
    expect(held).toEqual(added);
    if (added.join() !== without.join()) moves++;
  });
  // Or there'd be nothing to see.
  expect(moves).toBeGreaterThan(0);
});
