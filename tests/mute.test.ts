// Muted, the app has nothing to do with the computer's speakers: it doesn't ask for them at all.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AmpSound, isMuted, setMuted } from '../src/app/pico/host';
import { playPop } from '../src/app/pop';

let made: FakeContext[] = [];
class FakeContext {
  state = 'running';
  sampleRate = 48_000;
  currentTime = 0;
  destination = {};
  started = 0;
  constructor() {
    made.push(this);
  }
  createBuffer = (): object => ({ copyToChannel: () => {} });
  createBufferSource = (): object => ({ connect: () => {}, start: () => this.started++ });
  resume = async (): Promise<void> => {};
  close = async (): Promise<void> => void (this.state = 'closed');
}

beforeEach(() => {
  made = [];
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} });
});
afterEach(() => {
  setMuted(false);
  vi.unstubAllGlobals();
});

const SOME = new Float32Array(800).fill(0.1);

it('makes no sound while it’s muted, and goes on once it isn’t', () => {
  setMuted(true);
  expect(isMuted()).toBe(true);
  const sound = new AmpSound();
  sound.play(SOME, 48_000);
  expect(made).toHaveLength(0);
  setMuted(false);
  sound.play(SOME, 48_000);
  expect(made.map((c) => c.started)).toEqual([1]);
  // Muted half way through, the speakers are let go of at once.
  made[0].currentTime = 50;
  sound.play(SOME, 48_000);
  setMuted(true);
  expect(made[0].state).toBe('closed');
  sound.play(SOME, 48_000);
  expect(made).toHaveLength(1);
  // And then on others, whose time starts at 0.
  setMuted(false);
  sound.play(SOME, 48_000);
  expect(made[1].started).toBe(1);
  sound.close();
});

it('pops once as something burns out, lets go of the speakers after, and never asks for them while muted', async () => {
  let ended: (() => void) | undefined;
  class Ending extends FakeContext {
    override createBufferSource = (): object => ({
      connect: () => {},
      start: () => this.started++,
      set onended(fn: () => void) {
        ended = fn;
      },
    });
  }
  vi.stubGlobal('AudioContext', Ending);
  setMuted(true);
  playPop();
  expect(made).toHaveLength(0);
  setMuted(false);
  playPop();
  await Promise.resolve();
  expect(made.map((c) => c.started)).toEqual([1]);
  ended!();
  expect(made[0].state).toBe('closed');
});

it('doesn’t pop long after, once a browser lets the page play', async () => {
  let allow: () => void = () => {};
  class Waiting extends FakeContext {
    override resume = (): Promise<void> => new Promise((done) => (allow = done));
  }
  vi.stubGlobal('AudioContext', Waiting);
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  playPop();
  now.mockReturnValue(9000);
  allow();
  await Promise.resolve();
  expect(made.map((c) => c.started)).toEqual([0]);
  now.mockRestore();
});
