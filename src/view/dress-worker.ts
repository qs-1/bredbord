// The thread wires are dressed on: see dress-thread.ts.

import type { Dressed } from './harness';
import { dress } from './harness';
import type { DressJob } from './dress-thread';

const scope = self as unknown as {
  postMessage(m: (Dressed | null)[]): void;
  onmessage: ((e: MessageEvent<DressJob>) => void) | null;
};
scope.onmessage = ({ data }) => scope.postMessage(dress(data.drawn, data.blocks, data.posts));
