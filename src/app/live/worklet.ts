// On the computer's audio thread: hands what comes in from the microphone to the circuit's own thread, and plays what
// comes back. It does nothing else, as it has 2.7 ms for each go and mustn't ever be late.

import type { FromLine, ToLine } from '../../engine/sim/live/messages';
import { Line } from './line';

/** Page to audio thread: the way to the circuit's, and which run of it is played (0: none is). */
export type ToWorklet = { port: MessagePort } | { run: number };
/** And back, a few dozen times a second: what came in, for the desk to show, and how the playing goes. */
export interface FromWorklet {
  samples: Float32Array;
  /** Samples from coming in to going out; 0 while nothing plays. */
  delay: number;
  gaps: number;
  late: boolean;
  /** The loudest that has gone out since the last time. */
  loudest: number;
}

/** What TypeScript has no words for: these are only there on the audio thread. */
declare const registerProcessor: (name: string, of: unknown) => void;
declare const AudioWorkletProcessor: new () => { readonly port: MessagePort };

const TELL = 1024;

class LiveProcessor extends AudioWorkletProcessor {
  private circuit: MessagePort | null = null;
  private run = 0;
  private line = new Line();
  private late = false;
  private told = new Float32Array(TELL);
  private toldTo = 0;
  private loudest = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<ToWorklet>) => {
      if ('port' in data) {
        this.circuit = data.port;
        this.circuit.onmessage = ({ data: back }: MessageEvent<ToLine>) => {
          if (back.run !== this.run) return;
          this.late = 'skipped' in back;
          if ('skipped' in back) this.line.skip(back.skipped);
          else this.line.push(back.samples);
        };
      } else if (data.run !== this.run) {
        this.run = data.run;
        this.line = new Line();
        this.late = false;
      }
    };
  }

  process([input]: Float32Array[][], [output]: Float32Array[][]): boolean {
    const [out] = output;
    // Nothing connected is silence.
    const heard = input[0] ? input[0].slice() : new Float32Array(out.length);
    this.tell(heard);
    if (!this.run || !this.circuit) return true;
    this.line.send(heard.length);
    this.circuit.postMessage({ run: this.run, samples: heard } satisfies FromLine, [heard.buffer]);
    this.line.pull(out);
    for (const v of out) this.loudest = Math.max(this.loudest, Math.abs(v));
    return true;
  }

  private tell(heard: Float32Array): void {
    this.told.set(heard, this.toldTo);
    this.toldTo += heard.length;
    if (this.toldTo < TELL) return;
    const { told: samples, line, late, loudest } = this;
    const news: FromWorklet = { samples, delay: this.run ? line.delay : 0, gaps: line.gaps, late, loudest };
    this.port.postMessage(news, [samples.buffer]);
    this.told = new Float32Array(TELL);
    this.toldTo = this.loudest = 0;
  }
}

registerProcessor('live', LiveProcessor);
