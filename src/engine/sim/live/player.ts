// A circuit with live sound going into it, worked out as the sound comes: a block of samples in, and as many out of
// what's listened to. It's a second one, by itself, beside the one on the desk, which is only looked at and so can be
// a moment behind. What's heard can't.

import type { CircuitDoc, HoleRef } from '../../circuit';
import { LIVE_HZ, liveIn } from '../../live-in';
import { Connectivity } from '../../netlist';
import { Ear, headphones, soft } from '../ear';
import type { ModuleState } from '../modules/index';
import { Simulator } from '../simulator';
import type { Sounding } from '../sound';

/** The circuit to play, and where on it somebody has headphones on. */
export interface Playing {
  doc: CircuitDoc;
  pressed: ReadonlySet<string>;
  listen: HoleRef | null;
}

/** Circuit time it's given before the first sound, seconds: for its capacitors to charge, and its code to be made. */
const SETTLE = 0.5;
/** How often it looks which parts make a sound, seconds. */
const LOOK = 0.25;
/** Seconds to come up to full loudness: nobody wants a thump. */
const FADE = 0.3;
/** Samples an ear may be short of a block by, since a sample can fall either side of its end. */
const SPARE = 2;

export class LivePlayer {
  private readonly sim = new Simulator();
  private readonly ear = new Ear(headphones());
  /** What's heard, and how far it has been, in its own samples. */
  private sources = new Map<Sounding, number>();
  private listens = false;
  private looked = -Infinity;
  private loud = 0;
  private begun = false;

  set({ doc, pressed, listen }: Playing): void {
    this.sim.run(doc, new Connectivity(doc), pressed, true);
    if (!this.begun) {
      this.begun = true;
      // Before anybody listens: after the jolt of coming on, all that follows would be too quiet for them.
      liveIn.stop();
      this.sim.advance(SETTLE);
      liveIn.start();
      liveIn.put(this.sim.time);
    }
    const net = listen ? this.sim.netOf(listen) : -1;
    this.listens = net >= 0;
    this.sim.ears = this.listens ? [{ net, ear: this.ear }] : [];
    this.look();
  }

  /** Which parts make a sound just now: buzzers and speakers with power. */
  private look(): void {
    this.looked = this.sim.time;
    const now = new Map<Sounding, number>();
    const add = (s: Sounding): void => void now.set(s, this.sources.get(s) ?? s.written);
    if (this.listens) add(this.ear);
    for (const { sound } of this.sim.snapshot().modules.values() as Iterable<ModuleState>) if (sound) add(sound);
    this.sources = now;
  }

  /** What comes out while `block` goes in. */
  play(block: Float32Array): Float32Array {
    const n = block.length;
    const out = new Float32Array(n);
    if (!this.begun) return out;
    liveIn.hear(block);
    this.sim.advance(Math.max(0, liveIn.known - 1e-9 - this.sim.time));
    for (const [source, heard] of this.sources) this.sources.set(source, this.add(source, heard, out));
    for (let i = 0; i < n; i++) {
      this.loud = Math.min(1, this.loud + 1 / (FADE * LIVE_HZ));
      out[i] = soft(out[i] * this.loud);
    }
    if (this.sim.time - this.looked > LOOK) this.look();
    return out;
  }

  /** Lets `block` go by unheard, since there's no time for it: nothing in the circuit moves on. */
  skip(block: Float32Array): void {
    liveIn.hear(block);
    if (this.begun) liveIn.put(this.sim.time);
    this.loud = 0;
  }

  /** Adds what `source` has made since sample `at` to `out`, and says how far that is. */
  private add({ ring, written, hz }: Sounding, at: number, out: Float32Array): number {
    const step = hz / LIVE_HZ;
    const takes = out.length * step;
    // Too few yet, or far too many: it goes on from where there'll always be enough.
    const from = at + takes > written || at + takes < written - 64 ? written - SPARE - takes : at;
    const sample = (k: number): number => (k < 0 ? 0 : ring[k & (ring.length - 1)]);
    for (let i = 0; i < out.length; i++) {
      const x = from + i * step;
      const k = Math.floor(x);
      out[i] += x === k ? sample(k) : sample(k) + (sample(Math.min(k + 1, written - 1)) - sample(k)) * (x - k);
    }
    return from + takes;
  }
}
