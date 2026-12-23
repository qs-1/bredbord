// Live sound going into a circuit as it comes: the engine never guesses at what hasn't come yet, and the queue for the
// speakers keeps the delay as short as it can be.

import { afterEach, describe, expect, it } from 'vitest';
import { Line } from '../src/app/live/line';
import { readDoc } from '../src/engine/document';
import { wavesOf, waveSays, withinReach } from '../src/engine/generator';
import { LIVE_HZ, LiveIn, liveIn } from '../src/engine/live-in';
import { Connectivity } from '../src/engine/netlist';
import { Ear, EAR_HZ, headphones, soft } from '../src/engine/sim/ear';
import { LivePlayer } from '../src/engine/sim/live/player';
import { Simulator } from '../src/engine/sim/simulator';
import { playedBy } from '../src/engine/sounds';
import { fuzzPedal } from '../src/app/examples/make/projects';
import type { CircuitDoc } from '../src/engine/circuit';

const guitar = playedBy({ wave: 'guitar' })!;
const OUT = { board: 'b1', hole: 'a37' };
const pedal = (wave: 'guitar' | 'live'): CircuitDoc => {
  const doc = fuzzPedal();
  doc.generators![0].wave = wave;
  return doc;
};
const playing = (doc: CircuitDoc) => ({ doc, pressed: new Set<string>(), listen: OUT });
/** Plays the guitar in, from its start, in blocks as long as `lengths` in turn, and gives all that comes out. */
function through(player: LivePlayer, seconds: number, lengths: readonly number[]): Float32Array {
  const all: number[] = [];
  for (let i = 0, k = 0; i < seconds * LIVE_HZ; k++) {
    const block = Float32Array.from({ length: lengths[k % lengths.length] }, () => guitar.at(i++ / LIVE_HZ));
    const out = player.play(block);
    expect(out).toHaveLength(block.length);
    all.push(...out);
  }
  return Float32Array.from(all);
}
afterEach(() => liveIn.stop());

describe('sound as it comes in', () => {
  it('is what was heard, at the time it was, and nothing once it’s off', () => {
    const live = new LiveIn();
    expect([live.at(1), live.known]).toEqual([0, Infinity]);
    live.start();
    live.hear(Float32Array.from({ length: 480 }, (_, k) => Math.sin(k / 20)));
    live.put(3);
    expect(live.known).toBeCloseTo(3, 9);
    // 100.5 samples before the last it can draw to, which is 478.
    expect(live.at(3 - 100.5 / LIVE_HZ)).toBeCloseTo(Math.sin(377.5 / 20), 4);
    live.stop();
    expect(live.at(3 - 0.001)).toBe(0);
  });

  it('is waited for by the solver: worked out in little blocks it’s the same as all at once', () => {
    const together = through(new LivePlayer(), 0.05, [128]);
    expect(together.every((v) => v === 0)).toBe(true);
    const [small, large] = [[128], [512, 64, 1000]].map((lengths) => {
      const player = new LivePlayer();
      player.set(playing(pedal('live')));
      return through(player, 0.8, lengths);
    });
    const most = small.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(most).toBeGreaterThan(0.05);
    // Where blocks end a sample can come out one later, so they're compared at the best of a few places.
    const apart = [-3, -2, -1, 0, 1, 2, 3].map((by) => {
      let sum = 0;
      for (let i = 20_000; i < 38_000; i++) sum += (small[i] - large[i + by]) ** 2;
      return Math.sqrt(sum / 18_000);
    });
    expect(Math.min(...apart)).toBeLessThan(most * 0.02);
  }, 60_000);

  it('comes out of a circuit as the same sound does that was there all along', () => {
    const player = new LivePlayer();
    player.set(playing(pedal('live')));
    const live = through(player, 1, [128]);
    // The same circuit, given as long to settle, with the generator's own guitar starting at the same moment.
    const doc = pedal('guitar');
    const sim = new Simulator();
    const quiet = structuredClone(doc);
    quiet.generators![0].volts = 0;
    sim.run(quiet, new Connectivity(quiet), new Set(), true);
    // It goes round every 4.8 seconds.
    sim.advance(4.8);
    sim.run(doc, new Connectivity(doc), new Set(), true);
    const ear = new Ear(headphones());
    sim.ears = [{ net: sim.netOf(OUT), ear }];
    sim.advance(1);
    const there = Float32Array.from({ length: EAR_HZ }, (_, i) => soft(ear.ring[i & (ear.ring.length - 1)]));
    const from = EAR_HZ - 20_000;
    const apart = Array.from({ length: 40 }, (_, by) => {
      let [sum, size] = [0, 0];
      for (let i = from; i < EAR_HZ - 100; i++) {
        sum += (live[i] - there[i - by + 10]) ** 2;
        size += there[i - by + 10] ** 2;
      }
      return Math.sqrt(sum / size);
    });
    expect(Math.min(...apart)).toBeLessThan(0.05);
  }, 60_000);

  it('goes on after a stretch there was no time for, and after an edit', () => {
    const player = new LivePlayer();
    player.set(playing(pedal('live')));
    through(player, 0.4, [128]);
    player.skip(new Float32Array(9600));
    const doc = pedal('live');
    doc.parts.find((p) => p.def === 'pot')!.state = 500;
    player.set(playing(doc));
    const after = through(player, 0.8, [128]);
    expect(after.every(Number.isFinite)).toBe(true);
    expect(after.slice(-9600).reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeGreaterThan(0.05);
  }, 60_000);
});

describe('the queue for the speakers', () => {
  const BLOCK = 128;
  /** Runs it for `blocks`, with what's sent coming back `late(k)` blocks later. Gives what came out, and the delay as it went. */
  function runs(line: Line, blocks: number, late: (k: number) => number): { out: Float32Array; delays: number[] } {
    const due: { at: number; samples: Float32Array }[] = [];
    const out = new Float32Array(blocks * BLOCK);
    const delays: number[] = [];
    for (let k = 0; k < blocks; k++) {
      line.send(BLOCK);
      const at = Math.max(k + late(k), due.at(-1)?.at ?? 0);
      const samples = new Float32Array(BLOCK);
      for (let i = 0; i < BLOCK; i++) samples[i] = Math.sin((k * BLOCK + i) / 30);
      due.push({ at, samples });
      while (due.length && due[0].at <= k) line.push(due.shift()!.samples);
      line.pull(out.subarray(k * BLOCK, (k + 1) * BLOCK));
      delays.push(line.delay);
    }
    return { out, delays };
  }
  const roughest = (out: Float32Array, from = 0): number => {
    let most = 0;
    for (let i = from + 1; i < out.length; i++) most = Math.max(most, Math.abs(out[i] - out[i - 1]));
    return most;
  };

  it('plays everything in order, always as far behind', () => {
    const line = new Line();
    const { out, delays } = runs(line, 600, () => 1);
    expect(line.gaps).toBe(0);
    // Once it has let go of what it started with and didn't need.
    expect(new Set(delays.slice(200)).size).toBe(1);
    const delay = delays.at(-1)!;
    expect(delay).toBeLessThanOrEqual(512);
    const i = 60_000;
    expect(out[i]).toBeCloseTo(Math.sin((i - delay) / 30), 5);
  });

  it('has a gap when something’s late, with no click, and more in hand from then on', () => {
    const line = new Line();
    const { out, delays } = runs(line, 400, (k) => (k >= 100 && k < 110 ? 8 : 1));
    expect(line.gaps).toBe(1);
    expect(delays.at(-1)!).toBeGreaterThan(delays[50]);
    // A sine of that pitch goes up 0.033 a sample; a click would be near 1.
    expect(roughest(out)).toBeLessThan(0.08);
  });

  it('gives back delay that’s never needed, without a click either', () => {
    const line = new Line();
    const blocks = Math.round((6 * LIVE_HZ) / BLOCK);
    const { out, delays } = runs(line, blocks, (k) => (k === 60 ? 12 : 0));
    expect(delays[400]).toBeGreaterThan(1000);
    expect(delays.at(-1)!).toBeLessThan(450);
    expect(line.gaps).toBe(1);
    expect(roughest(out)).toBeLessThan(0.08);
  });

  it('has fewer and fewer gaps when something’s late every so often', () => {
    const line = new Line();
    // Held up for 20 ms every 3 seconds, for two minutes.
    const every = Math.round((3 * LIVE_HZ) / BLOCK);
    const after = (seconds: number): number => {
      runs(line, Math.round((seconds * LIVE_HZ) / BLOCK), (k) => (k % every === every - 1 ? 8 : 0));
      return line.gaps;
    };
    const [first, all] = [after(60), after(60)];
    expect(first).toBeLessThan(8);
    expect(all - first).toBeLessThan(3);
  });

  it('starts over after a stretch that’s let go by, with no more delay than at first', () => {
    const line = new Line();
    runs(line, 50, () => 1);
    line.send(9600);
    line.skip(9600);
    const { delays } = runs(line, 50, () => 1);
    expect(delays.at(-1)!).toBeLessThanOrEqual(640);
  });
});

describe('a generator with live input', () => {
  it('is saved as that, and is no wave to come to by pressing its key', () => {
    const doc = pedal('live');
    const read = readDoc(JSON.parse(JSON.stringify(doc)));
    expect('doc' in read && read.doc.generators![0]).toMatchObject({ wave: 'live', volts: 0.2 });
    expect(wavesOf({ wave: 'sine' })).not.toContain('live');
    expect(wavesOf({ wave: 'live' })).toContain('live');
    expect(waveSays({ wave: 'live', hz: 1000, speed: 2 })).toBe('Live input');
    expect(withinReach({ ...doc.generators![0] }).wave).toBe('live');
  });
});
