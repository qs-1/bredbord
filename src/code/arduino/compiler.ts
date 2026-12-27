// The Arduino compiler as the rest of the app sees it. It runs in one worker, a sketch at a time: while it's
// busy only the newest waits, as the ones typed in between don't matter any more.

import type { SketchBoard } from './sketch';
import type { Compiled } from './toolchain';
import type { Answer, Ask } from './worker';
import CompilerWorker from './worker?worker&inline';

interface Job {
  sketch: string;
  board: SketchBoard;
  progress(got: number): void;
  done(result: Compiled | null): void;
  failed(err: Error): void;
}

/** The site's own copy. The phone app's desk is a file on the phone, so it asks the site for them. */
const base = (): string =>
  new URL(
    `${import.meta.env.BASE_URL}arduino/`,
    location.protocol === 'file:' ? 'https://bredbord.vercel.app' : location.href,
  ).href;

let worker: Worker | null = null;
let running: Job | null = null;
let waiting: Job | null = null;
let id = 0;

function next(): void {
  running = waiting;
  waiting = null;
  if (!running) return;
  worker ??= new CompilerWorker();
  const job = running;
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    if (data.id !== id) return;
    if ('got' in data) return job.progress(data.got);
    if ('done' in data) job.done(data.done);
    else job.failed(new Error(data.failed));
    next();
  };
  worker.onerror = (e) => {
    worker?.terminate();
    worker = null;
    job.failed(new Error(e.message));
    next();
  };
  worker.postMessage({ id: ++id, sketch: job.sketch, board: job.board, base: base() } satisfies Ask);
}

/** Compiles a sketch. Null if another was asked for before this one's turn came. */
export const compileSketch = (
  sketch: string,
  board: SketchBoard,
  progress: (got: number) => void,
): Promise<Compiled | null> =>
  new Promise((done, failed) => {
    waiting?.done(null);
    waiting = { sketch, board, progress, done, failed };
    if (!running) next();
  });
