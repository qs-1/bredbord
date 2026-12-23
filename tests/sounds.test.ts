// Sounds a signal generator plays into a circuit: that they're what they're called, and come through a circuit whole.

import { describe, expect, it } from 'vitest';
import { startOf } from '../src/app/sound-file';
import type { GeneratorDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { readDoc } from '../src/engine/document';
import { waveOf, withinReach } from '../src/engine/generator';
import { Ear, EAR_HZ } from '../src/engine/sim/ear';
import { electricalKey } from '../src/engine/sim/simulator';
import { soundSince } from '../src/engine/sim/sound';
import { OWN_HZ, OWN_LENGTH, packSound, playedBy, soundKey } from '../src/engine/sounds';
import { Bench, h, railNear } from './helpers/bench';

const HZ = 48_000;
const read = (g: Parameters<typeof playedBy>[0], from: number, seconds: number): Float32Array => {
  const play = playedBy(g)!;
  return Float32Array.from({ length: Math.round(seconds * HZ) }, (_, i) => play.at(from + i / HZ));
};
const rms = (list: ArrayLike<number>): number =>
  Math.sqrt(Array.from(list).reduce((sum, v) => sum + v * v, 0) / list.length);
/** The note in there: where it's most like itself a turn later. */
function pitch(samples: Float32Array, low: number, high: number): number {
  const like = (lag: number): number => {
    let sum = 0;
    for (let i = 0; i + lag < samples.length; i++) sum += samples[i] * samples[i + lag];
    return sum / (samples.length - lag);
  };
  let [best, most] = [0, -Infinity];
  for (let lag = Math.floor(HZ / high); lag <= HZ / low; lag++) {
    const v = like(lag);
    if (v > most) [best, most] = [lag, v];
  }
  const [a, b, c] = [like(best - 1), most, like(best + 1)];
  return HZ / (best + (a - c) / (2 * (a - 2 * b + c)));
}

describe('the sounds there are', () => {
  it('are as loud as they may be, and join up as they go round', () => {
    for (const wave of ['guitar', 'drums'] as const) {
      const round = read({ wave }, 0, 4.8);
      expect(round.reduce((most, v) => Math.max(most, Math.abs(v)), 0)).toBeCloseTo(1, 2);
      expect(rms(round)).toBeGreaterThan(0.05);
      const seam = read({ wave }, 4.8 - 0.001, 0.002);
      const jump = (list: Float32Array): number =>
        list.slice(1).reduce((most, v, i) => Math.max(most, Math.abs(v - list[i])), 0);
      expect(jump(seam)).toBeLessThan(jump(round) + 1e-6);
      expect(jump(round)).toBeLessThan(0.4);
      expect(playedBy({ wave })!.at(4.8 * 7 + 1)).toBeCloseTo(playedBy({ wave })!.at(1), 6);
    }
  });

  it('the guitar is in tune', () => {
    // The single notes of the second bar: G, A, B and the E above the open one.
    for (const [beat, hz] of [
      [4, 196],
      [4.5, 220],
      [5, 246.94],
      [7, 164.81],
    ]) {
      const cents = 1200 * Math.log2(pitch(read({ wave: 'guitar' }, beat * 0.6 + 0.05, 0.2), hz / 1.3, hz * 1.3) / hz);
      expect(Math.abs(cents), `${hz} Hz`).toBeLessThan(6);
    }
  });

  it('half as fast is an octave lower', () => {
    const slow = read({ wave: 'guitar', speed: 0.5 }, 8 * 0.6 + 0.1, 0.4);
    expect(pitch(slow, 80, 120)).toBeCloseTo(98, 0);
  });
});

describe('one of your own', () => {
  const own = Float32Array.from({ length: OWN_HZ }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 1000 * i) / OWN_HZ));

  it('comes back as it was, at its loudest', () => {
    const back = read({ wave: 'file', sound: packSound(own) }, 0.1, 0.5);
    const off = back.map((v, i) => v - Math.sin(2 * Math.PI * 1000 * (0.1 + i / HZ)));
    expect(rms(off)).toBeLessThan(0.02);
  });

  it('starts where there’s something to hear, with its channels as one', () => {
    const [left, right] = [new Float32Array(OWN_HZ), new Float32Array(OWN_HZ)];
    left.fill(0.4, OWN_HZ / 2);
    right.fill(0.2, OWN_HZ / 2);
    const start = startOf([left, right]);
    expect(start).toHaveLength(OWN_HZ / 2 + OWN_HZ / 100);
    expect(start[0]).toBe(0);
    expect(start[OWN_HZ / 100]).toBeCloseTo(0.6, 5);
    expect(startOf([new Float32Array(100)])).toHaveLength(0);
  });

  it('is cut to what a circuit can carry, and saved with it', () => {
    const long = packSound(new Float32Array(OWN_LENGTH * 2).fill(0.5));
    expect(atob(long)).toHaveLength(OWN_LENGTH);
    const b = new Bench();
    const g = {
      id: 'g1',
      x: 0,
      z: -90,
      wave: 'file',
      hz: 1000,
      volts: 0.2,
      offset: 0,
      sound: long,
      soundName: 'a.wav',
    };
    b.doc.generators = [{ ...(g as GeneratorDoc), speed: 0.5 }];
    const again = readDoc(JSON.parse(JSON.stringify(b.doc)));
    expect('doc' in again && again.whole && again.doc.generators).toEqual(b.doc.generators);
    // Past that it's no sound of ours.
    b.doc.generators[0].sound = `${long}AAAA`;
    const cut = readDoc(JSON.parse(JSON.stringify(b.doc)));
    expect('doc' in cut && cut.doc.generators![0].sound).toBeUndefined();
  });

  it('is nothing until there is one, and another one is a change to the circuit', () => {
    const g: GeneratorDoc = { id: 'g1', x: 0, z: 0, wave: 'file', hz: 1000, volts: 1, offset: 0.5 };
    const { wave } = waveOf(g, 0, 0);
    expect([wave.dc, wave.amp]).toEqual([0.5, 0]);
    const b = new Bench();
    b.doc.generators = [{ ...g, sound: packSound(own) }];
    const key = electricalKey(b.doc);
    expect(key.length).toBeLessThan(3000);
    b.doc.generators = [{ ...g, sound: packSound(own.map((v, i) => (i % 7 ? v : -v))) }];
    expect(electricalKey(b.doc)).not.toBe(key);
    expect(soundKey(undefined)).toBe(soundKey(''));
  });

  it('plays between a quarter and four times as fast', () => {
    const set = { hz: 1000, volts: 1, offset: 0 };
    expect(withinReach({ ...set, speed: 9 }).speed).toBe(4);
    expect(withinReach({ ...set, speed: 0 }).speed).toBe(0.25);
    expect('speed' in withinReach({ ...set, speed: 1 })).toBe(false);
  });
});

describe('a sound through a circuit', () => {
  function driven(set: Partial<GeneratorDoc>): Bench {
    const b = new Bench();
    b.doc.generators = [{ id: 'g1', x: -150, z: 0, wave: 'guitar', hz: 1000, volts: 2, offset: 0, ...set }];
    b.doc.wires.push({ id: 'g1o', a: { board: 'g1', hole: 'OUT' }, b: h('a5'), color: 'red' });
    b.doc.wires.push({ id: 'g1g', a: { board: 'g1', hole: 'GND' }, b: h('T-1'), color: 'black' });
    return b;
  }
  /** What's heard at a hole from 0.6 to 1.1 seconds. */
  function hear(b: Bench, hole: string): Float32Array {
    b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true);
    const ear = new Ear((v) => v);
    b.sim.ears = [{ net: b.sim.netOf(h(hole)), ear }];
    for (let k = 0; k < 110; k++) b.sim.advance(0.01);
    return soundSince(ear, 0)!.samples.slice(-EAR_HZ / 2);
  }
  /** How far one is from the other, which the ear's filter gives 11 samples late. */
  const apart = (heard: Float32Array, meant: Float32Array): number =>
    rms(heard.slice(11).map((v, i) => v - meant[i])) / rms(meant);

  it('is heard as it was played', () => {
    expect(apart(hear(driven({}), 'b5'), read({ wave: 'guitar' }, 0.6, 0.5))).toBeLessThan(0.003);
  });

  it('is rounded off by two diodes as each moment of it would be', () => {
    const b = driven({});
    b.part('r', 'resistor', ['b5', 'b15'], { value: 10_000 });
    b.part('d1', '1N4148', ['a15', railNear('T-', 15)]).part('d2', '1N4148', [railNear('T-', 20), 'c15']);
    // Nothing in it takes any time: each voltage in has the one that comes out of it, solved here by halving.
    const [amps, slope] = [2.52e-9, 1.752 * 0.02585];
    const out = read({ wave: 'guitar' }, 0.6, 0.5).map((v) => {
      let [lo, hi] = [-1, 1];
      for (let k = 0; k < 40; k++) {
        const x = (lo + hi) / 2;
        if ((v - x) / 10_050 > 2 * amps * Math.sinh(x / slope)) lo = x;
        else hi = x;
      }
      return lo;
    });
    expect(apart(hear(b, 'd15'), out)).toBeLessThan(0.02);
  });

  it('goes as well through a capacitor, and nothing but resistors', () => {
    const b = driven({ wave: 'drums' });
    b.part('r', 'resistor', ['b5', 'b15'], { value: 1000 });
    b.part('c', 'cap-ceramic', ['a15', railNear('T-', 15)], { value: 100e-9 });
    expect(rms(hear(b, 'c15'))).toBeGreaterThan(0.005);
    const half = driven({ wave: 'drums' });
    half.part('r', 'resistor', ['b5', 'b15'], { value: 1000 });
    half.part('r2', 'resistor', ['a15', railNear('T-', 15)], { value: 1050 });
    const meant = read({ wave: 'drums' }, 0.6, 0.5).map((v) => v / 2);
    expect(apart(hear(half, 'c15'), meant)).toBeLessThan(0.05);
  });
});
