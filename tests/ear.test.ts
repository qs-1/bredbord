// Listening to a circuit: what a pair of headphones on a net hears, and the small speaker.

import { describe, expect, it } from 'vitest';
import type { GeneratorDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { Ear, EAR_HZ, headphones } from '../src/engine/sim/ear';
import type { Speaker } from '../src/engine/sim/modules/speaker';
import { soundSince } from '../src/engine/sim/sound';
import { Bench, h, railNear } from './helpers/bench';
import { tone } from './helpers/reference';

/** A powered board with a generator's OUT in column 5 and its GND on the top − rail. */
function driven(set: Partial<GeneratorDoc>): Bench {
  const b = new Bench();
  b.doc.generators = [{ id: 'g1', x: -150, z: 0, wave: 'sine', hz: 1000, volts: 2, offset: 0, ...set }];
  b.doc.wires.push({ id: 'g1o', a: { board: 'g1', hole: 'OUT' }, b: h('a5'), color: 'red' });
  b.doc.wires.push({ id: 'g1g', a: { board: 'g1', hole: 'GND' }, b: h('T-1'), color: 'black' });
  return b;
}
const start = (b: Bench): Bench => (b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true), b);

/** Listens to a hole for `seconds` with what gives the volts as they are, in frames of all lengths. */
function listen(b: Bench, hole: string, seconds: number, settle = 0): Float32Array {
  const ear = new Ear((v) => v);
  b.sim.ears = [{ net: b.sim.netOf(h(hole)), ear }];
  for (let left = settle + seconds, k = 0; left > 1e-9; k++) {
    const frame = Math.min(left, [0.016, 0.0031, 0.02, 0.0007][k % 4]);
    b.sim.advance(frame);
    left -= frame;
  }
  return soundSince(ear, 0)!.samples.slice(-Math.round(seconds * EAR_HZ));
}
/** How loud `hz` is in there. */
function loudness(samples: Float32Array, hz: number): number {
  let [re, im] = [0, 0];
  const n = samples.length;
  samples.forEach((v, k) => {
    const window = 1 - Math.cos((2 * Math.PI * (k + 0.5)) / n);
    re += v * window * Math.cos((2 * Math.PI * hz * k) / EAR_HZ);
    im += v * window * Math.sin((2 * Math.PI * hz * k) / EAR_HZ);
  });
  return (2 * Math.hypot(re, im)) / n;
}

describe('an ear', () => {
  it('hears a sine as it is, a sample for each 48,000th of a second', () => {
    const b = start(driven({}));
    const heard = listen(b, 'b5', 0.1, 0.02);
    expect(heard).toHaveLength(4800);
    const { height, distortion } = tone([...heard], 48);
    expect(height).toBeCloseTo(1, 2);
    expect(distortion).toBeLessThan(1e-3);
  });

  it('hears a square wave with nothing in it that isn’t there', () => {
    // 1000 Hz goes into 48,000 evenly and hides what goes wrong; this doesn't.
    const heard = listen(start(driven({ wave: 'square', hz: 1234 })), 'b5', 0.25, 0.02);
    expect(loudness(heard, 1234)).toBeCloseTo(4 / Math.PI, 2);
    expect(loudness(heard, 3 * 1234)).toBeCloseTo(4 / Math.PI / 3, 2);
    // Where its harmonics past what can be heard would fold back to, if it were read at points: the 37th and 41st.
    for (const n of [37, 39, 41, 77, 79]) {
      const folded = Math.abs(((n * 1234 + EAR_HZ / 2) % EAR_HZ) - EAR_HZ / 2);
      expect(loudness(heard, folded)).toBeLessThan(1e-3);
    }
  });

  it('hears nothing of what’s too quick to hear', () => {
    // It would come out at 100 Hz, read 48,000 times a second.
    const heard = listen(start(driven({ hz: 48_100 })), 'b5', 0.1, 0.02);
    expect(Math.max(...heard.map(Math.abs))).toBeLessThan(2e-3);
  });

  it('hears the same through a capacitor and past diodes as there is', () => {
    // The low-pass: 1 kΩ and 159 nF turn at 1 kHz, where 0.707 of it is left.
    const slow = driven({});
    slow.part('r', 'resistor', ['b5', 'b15'], { value: 1000 });
    slow.part('c', 'cap-ceramic', ['a15', railNear('T-', 15)], { value: 159e-9 });
    expect(tone([...listen(start(slow), 'c15', 0.05, 0.02)], 48).height).toBeCloseTo(0.69, 1);
    const bent = driven({});
    bent.part('r', 'resistor', ['b5', 'b15'], { value: 10_000 });
    bent.part('d1', '1N4148', ['a15', railNear('T-', 15)]).part('d2', '1N4148', [railNear('T-', 20), 'c15']);
    const { height, distortion } = tone([...listen(start(bent), 'd15', 0.05, 0.02)], 48);
    expect(height).toBeCloseTo(0.505, 1);
    expect(distortion).toBeGreaterThan(0.05);
  });

  it('starts from what’s there, with no thump, and again after a while away', () => {
    const ear = new Ear((v) => v);
    ear.follow(1, 1.00101, (out) => out.fill(5 / (EAR_HZ * 4), 0, 194));
    const { samples, to } = soundSince(ear, 0)!;
    expect(samples.length).toBe(48);
    for (const v of samples) expect(v).toBeCloseTo(5, 3);
    ear.follow(2, 2.00101, (out) => out.fill(-3 / (EAR_HZ * 4), 0, 194));
    for (const v of soundSince(ear, to)!.samples) expect(v).toBeCloseTo(-3, 3);
  });
});

describe('headphones', () => {
  const peak = (volts: number, seconds = 1): number => {
    const hears = headphones();
    let most = 0;
    for (let k = 0; k < seconds * EAR_HZ; k++) {
      const out = Math.abs(hears(3 + volts * Math.sin((2 * Math.PI * 440 * k) / EAR_HZ)));
      if (k > EAR_HZ / 2) most = Math.max(most, out);
    }
    return most;
  };
  it('make a few millivolts heard and leave a loud one louder, never past what speakers take', () => {
    expect(peak(0.01)).toBeGreaterThan(0.05);
    // What a guitar gives is easily heard and no louder: at 0.35 it made somebody jump. Nor does 20 V get there.
    expect(peak(0.1)).toBeGreaterThan(0.1);
    expect(peak(0.1)).toBeLessThan(0.15);
    expect(peak(20)).toBeLessThan(0.4);
    expect(peak(0.1)).toBeGreaterThan(peak(0.01) * 1.4);
    expect(peak(2)).toBeGreaterThan(peak(0.1) * 1.4);
    expect(peak(100)).toBeLessThanOrEqual(1);
  });
  it('are quiet on a steady voltage', () => {
    const hears = headphones();
    for (let k = 0; k < 1000; k++) expect(hears(5)).toBe(0);
  });
});

describe('the small speaker', () => {
  const played = (set: Partial<GeneratorDoc>): { speaker: Speaker; b: Bench } => {
    const b = driven(set).part('ls', 'speaker-8ohm', ['c5', 'c6']);
    b.doc.wires.push({ id: 'back', a: h('a6'), b: h(railNear('T-', 11)), color: 'black' });
    start(b);
    b.sim.advance(1);
    return { b, speaker: b.sim.snapshot().modules.get('ls') as Speaker };
  };
  const heard = (speaker: Speaker): number =>
    Math.max(...soundSince(speaker.sound, speaker.sound.written - 9600)!.samples.map(Math.abs));

  it('takes the current 8 ohms do, and plays what’s across it', () => {
    // 10 V through the generator's 50 ohms leaves 8 / 58 of it.
    const { b, speaker } = played({ volts: 20, hz: 3000 });
    const volts = (10 * 8) / 58;
    expect(speaker.watts).toBeCloseTo(volts ** 2 / 2 / 8, 2);
    expect(speaker.says()).toMatch(/^Playing, 1\d\d mW$/);
    expect(heard(speaker)).toBeGreaterThan(0.5);
    expect(b.sim.snapshot().problems.filter((p) => p.partId === 'ls')).toEqual([]);
  });

  it('hardly plays what’s low, and rests on a steady voltage', () => {
    const [low, high] = [played({ volts: 10, hz: 100 }), played({ volts: 10, hz: 3000 })];
    expect(heard(low.speaker)).toBeLessThan(heard(high.speaker) / 20);
    const steady = played({ wave: 'square', hz: 0.1 }).speaker;
    expect(heard(steady)).toBeLessThan(1e-3);
    // Its cone is held out where the voltage puts it, all the same.
    expect(steady.moved).toBeCloseTo(8 / 58 / 2, 2);
  });

  it('says so when it’s given more than it can take', () => {
    const b = new Bench().part('ls', 'speaker-8ohm', ['c5', 'c6']);
    b.wire('a5', railNear('T+', 5)).wire('a6', railNear('T-', 11));
    start(b);
    b.sim.advance(1);
    expect(b.sim.snapshot().problems.find((p) => p.partId === 'ls')?.message).toMatch(
      /^Too much power: \d\.\d W, limit 0\.5 W\.$/,
    );
  });
});
