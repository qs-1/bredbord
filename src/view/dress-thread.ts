// Dresses wires on a thread of their own. Any one wire can move any other's lane, so a change to one means working
// them all out again: half a second or more for the 8-bit computer, which the desk can't stand still for.

import { dress, type Block, type Drawn, type Dressed, type Post } from './harness';

/** What `dress` is given, in plain numbers: what the desk keeps of them besides can't be sent to a thread. */
export interface DressJob {
  drawn: Drawn[];
  blocks: Block[];
  posts: Post[];
}

type Done = (wires: (Dressed | null)[]) => void;

/** Something that dresses wires in its own time. Asked again before it's done, only the last one asked for is answered. */
export interface Dresser {
  dress(drawn: readonly Drawn[], blocks: readonly Block[], posts: readonly Post[], done: Done): void;
}

/** The part of a Worker that's used. */
export type DressWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

export class DressThread implements Dresser {
  private worker: DressWorker | null = null;
  private busy = false;
  private wanted: { job: DressJob; done: Done } | null = null;

  constructor(private readonly start: () => DressWorker) {}

  dress(drawn: readonly Drawn[], blocks: readonly Block[], posts: readonly Post[], done: Done): void {
    this.wanted = {
      job: {
        drawn: drawn.map((d) => ({ path: d.path.map(({ x, z }) => ({ x, z })) })),
        blocks: blocks.map(({ minX, maxX, minZ, maxZ }) => ({ minX, maxX, minZ, maxZ })),
        posts: posts.map(({ x, z, r }) => ({ x, z, r })),
      },
      done,
    };
    if (!this.busy) this.send();
  }

  private send(): void {
    const sent = this.wanted!;
    try {
      const worker = (this.worker ??= this.start());
      worker.onmessage = ({ data }: MessageEvent<(Dressed | null)[]>) => {
        this.busy = false;
        // Something has changed since: what's wanted now is worked out instead.
        if (this.wanted !== sent) return this.send();
        this.wanted = null;
        sent.done(data);
      };
      worker.onerror = () => this.here();
      this.busy = true;
      worker.postMessage(sent.job);
    } catch {
      // Not in the middle of being asked, as it would be with a thread.
      queueMicrotask(() => this.here());
    }
  }

  /** There's no thread to be had, or it broke: done on the page, which waits for it. */
  private here(): void {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    const { wanted } = this;
    this.wanted = null;
    if (wanted) wanted.done(dress(wanted.job.drawn, wanted.job.blocks, wanted.job.posts));
  }
}
