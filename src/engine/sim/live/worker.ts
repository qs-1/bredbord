// The thread a live circuit has to itself. Blocks of sound come straight from the audio thread and go straight back:
// the page, which may be busy drawing, has no part in it but to say what the circuit is.

import { LIVE_HZ } from '../../live-in';
import type { FromLine, ToLine, ToLive } from './messages';
import { LivePlayer, type Playing } from './player';

/** With this much waiting it's hopeless, and the rest is let go by, samples. */
const HOPELESS = 0.06 * LIVE_HZ;

const player = new LivePlayer();
let line: MessagePort | null = null;
let run = -1;
let next: Playing | null = null;
let waiting: Float32Array[] = [];

// Everything that has come by the time it gets to it is done at once: a message to itself comes after those waiting.
const { port1, port2 } = new MessageChannel();
let asked = false;
const soon = (): void => {
  if (!asked) port2.postMessage(0);
  asked = true;
};
port1.onmessage = () => {
  asked = false;
  if (next) player.set(next);
  next = null;
  if (!waiting.length || !line) return;
  const block = new Float32Array(waiting.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of waiting) {
    block.set(b, at);
    at += b.length;
  }
  waiting = [];
  if (block.length > HOPELESS) {
    player.skip(block);
    line.postMessage({ run, skipped: block.length } satisfies ToLine);
    return;
  }
  const samples = player.play(block);
  line.postMessage({ run, samples } satisfies ToLine, [samples.buffer]);
};

self.onmessage = ({ data }: MessageEvent<ToLive>) => {
  if ('port' in data) {
    line = data.port;
    line.onmessage = ({ data: { run: from, samples } }: MessageEvent<FromLine>) => {
      if (from !== run) return;
      waiting.push(samples);
      soon();
    };
    return;
  }
  if (data.run !== run) waiting = [];
  run = data.run;
  next = data.playing;
  soon();
};
