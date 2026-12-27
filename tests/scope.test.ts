import { describe, expect, it } from 'vitest';
import {
  acCoupled,
  addSample,
  autoSettings,
  autoset,
  channelChange,
  channelOf,
  channelsOf,
  chosenOf,
  findTrigger,
  flipped,
  formatFrequency,
  formatTime,
  formatVolts,
  holesOf,
  isScopeTerminal,
  knobChannel,
  measure,
  measureScreen,
  nearestStep,
  readingsBetween,
  SCOPE4_HOLES,
  SCOPE4_TERMINALS,
  SCOPE_HOLES,
  SCOPE_TIMEBASES,
  SCOPE_VOLTS_PER_DIV,
  stepSetting,
  terminalsOf,
  triggerOn,
  valueAt,
  valueUpTo,
  type Samples,
  type ScopeSet,
} from '../src/engine/scope';
import { readDoc } from '../src/engine/document';
import { setScopeSettings } from '../src/app/tools/edits';
import type { ScopeDoc } from '../src/engine/circuit';

describe('oscilloscope terminals', () => {
  it('keeps ground and both channels as independent high-impedance nets', () => {
    expect(SCOPE_HOLES.holes.map((h) => h.name)).toEqual(['GND', 'CH1', 'CH2']);
    expect(SCOPE_HOLES.groups).toEqual([[0], [1], [2]]);
    expect(isScopeTerminal('CH2')).toBe(true);
    expect(isScopeTerminal('V')).toBe(false);
  });

  it('has four on one with four, ground first, each far enough from the next to be clicked', () => {
    expect(SCOPE4_HOLES.holes.map((h) => h.name)).toEqual(['GND', 'CH1', 'CH2', 'CH3', 'CH4']);
    expect(SCOPE4_HOLES.groups).toEqual([[0], [1], [2], [3], [4]]);
    const across = Object.values(SCOPE4_TERMINALS).map((t) => t.x);
    // A click goes to a socket within 5.5 mm of it.
    for (let i = 1; i < across.length; i++) expect(across[i] - across[i - 1]).toBeGreaterThan(11);
    expect(holesOf({ channels: 4 }).hole('CH3')).toBeDefined();
    expect(holesOf({}).hole('CH3')).toBeUndefined();
    expect(Object.keys(terminalsOf({}))).toEqual(['GND', 'CH1', 'CH2']);
  });
});

describe('a scope’s channels', () => {
  const two: ScopeSet = { timebase: 0.1, voltsPerDiv: 2 };
  const four: ScopeSet = { ...two, channels: 4 };

  it('has CH2 go by CH1’s scale till it’s given its own', () => {
    expect(channelsOf(two)).toEqual(['CH1', 'CH2']);
    expect(channelsOf(four)).toHaveLength(4);
    expect(channelOf(two, 'CH2').voltsPerDiv).toBe(2);
    expect(channelOf({ ...two, voltsPerDiv: 10, wide1: true }, 'CH2').voltsPerDiv).toBe(20);
    expect(channelOf({ ...two, voltsPerDiv2: 5 }, 'CH2').voltsPerDiv).toBe(5);
    expect(channelOf({ ...four, voltsPerDiv4: 0.1 }, 'CH4').voltsPerDiv).toBe(0.1);
  });

  it('keeps 20 V a division as a 10 with a word beside it, for versions that stop at 10', () => {
    const s: ScopeDoc = { id: 'o', x: 0, z: 0, ...two };
    setScopeSettings(s, channelChange('CH1', { voltsPerDiv: 20 }));
    expect(s).toEqual({ id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 10, wide1: true });
    expect(channelOf(s, 'CH1').voltsPerDiv).toBe(20);
    // One of those turning it down leaves the word behind, where it means nothing.
    expect(channelOf({ ...s, voltsPerDiv: 5 }, 'CH1').voltsPerDiv).toBe(5);
    setScopeSettings(s, channelChange('CH1', { voltsPerDiv: 10 }));
    expect(s).toEqual({ id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 10 });
  });

  it('turns the shared knobs for the channel picked, or one that’s on', () => {
    expect(knobChannel(two, 'volts2')).toBe('CH2');
    expect(knobChannel(four, 'time')).toBeNull();
    expect(chosenOf(four)).toBe('CH1');
    expect(knobChannel({ ...four, chosen: 'CH3' }, 'volts')).toBe('CH3');
    expect(knobChannel({ ...four, chosen: 'CH3', off3: true, off1: true }, 'position')).toBe('CH2');
  });
});

describe('oscilloscope settings', () => {
  it('steps the time base 1-2-5 from 1 µs to 1 s a division, stopping at the ends', () => {
    expect(SCOPE_TIMEBASES[0]).toBe(1e-5);
    expect(SCOPE_TIMEBASES.at(-1)).toBe(10);
    expect(SCOPE_TIMEBASES.map((t) => formatTime(t / 10, ''))).toContain('2ms');
    expect(stepSetting(SCOPE_TIMEBASES, 0.02, 1)).toBe(0.05);
    expect(stepSetting(SCOPE_TIMEBASES, 0.02, -1)).toBe(0.01);
    expect(stepSetting(SCOPE_TIMEBASES, 10, 1)).toBe(10);
    expect(stepSetting(SCOPE_TIMEBASES, 1e-5, -1)).toBe(1e-5);
  });

  it('steps volts per division 1-2-5 from 50 mV to 20 V', () => {
    expect(SCOPE_VOLTS_PER_DIV).toEqual([0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20]);
    expect(nearestStep(SCOPE_VOLTS_PER_DIV, 1.9)).toBe(2);
  });

  it('keeps older saves, putting their settings on the new steps', () => {
    const read = readDoc({
      version: 1,
      boards: [],
      parts: [],
      wires: [],
      scopes: [{ id: 'o1', x: 0, z: 0, timebase: 0.5, voltsPerDiv: 5 }],
    });
    expect('doc' in read && read.doc.scopes).toEqual([{ id: 'o1', x: 0, z: 0, timebase: 0.5, voltsPerDiv: 5 }]);
    const odd = readDoc({
      version: 1,
      boards: [],
      parts: [],
      wires: [],
      scopes: [
        {
          id: 'o1',
          x: 0,
          z: 0,
          timebase: 0.03,
          voltsPerDiv: 3,
          trigger: { source: 'CH2', edge: 'fall', mode: 'nope', level: 1.5 },
          offset1: 9,
        },
      ],
    });
    expect('doc' in odd && odd.doc.scopes?.[0]).toEqual({
      id: 'o1',
      x: 0,
      z: 0,
      timebase: 0.02,
      voltsPerDiv: 2,
      offset1: 4,
      trigger: { source: 'CH2', edge: 'fall', mode: 'auto', level: 1.5 },
    });
  });
});

/** A square wave sampled every millisecond: high for `half` ms, low for `half` ms, starting high. */
function square(seconds: number, half: number): Samples {
  const trace: Samples = { t: [], v: [] };
  for (let i = 0; i <= seconds * 1000; i++) addSample(trace, i / 1000, Math.floor(i / half) % 2 ? 0 : 5);
  return trace;
}

describe('scope recording', () => {
  it('keeps a flat stretch as its two ends and a step as two points at one moment', () => {
    const trace: Samples = { t: [], v: [] };
    for (const [t, v] of [
      [0, 0],
      [1, 0],
      [2, 0],
      [2, 5],
      [3, 5],
    ])
      addSample(trace, t, v);
    addSample(trace, 4, 0);
    expect(trace.t).toEqual([0, 2, 2, 3, 4]);
    expect(trace.v).toEqual([0, 0, 5, 5, 0]);
    expect(valueAt(trace, 1)).toBe(0);
    expect(valueAt(trace, 2.5)).toBe(5);
    expect(valueAt(trace, 3.5)).toBe(2.5);
  });

  it('reads a moving voltage about a dozen times a time constant, and not at all when steady', () => {
    expect(readingsBetween(0, 1e-3, 1000).length).toBe(11);
    expect(readingsBetween(0, 1, 1000).length).toBe(63);
    expect(readingsBetween(0, 1, 0)).toEqual([]);
  });
});

describe('scope trigger', () => {
  const span = 0.5;

  it('puts a rising edge in the middle of the screen, with a whole screen of recording', () => {
    const trace = square(5, 50);
    for (const now of [4.93, 4.97, 5]) {
      const end = findTrigger(trace, now, span, 'rise', 2.5)!;
      expect(end).toBeLessThanOrEqual(now + 1e-9);
      const edge = end - span / 2;
      // That's a rising edge of the 10 Hz wave.
      expect(Math.round(edge * 1000) % 100).toBe(0);
      expect(valueAt(trace, edge + 0.002)).toBe(5);
      expect(valueAt(trace, edge - 0.002)).toBe(0);
    }
  });

  it('finds falling edges and other levels', () => {
    const trace = square(5, 50);
    const end = findTrigger(trace, 5, span, 'fall', 1)!;
    expect(valueAt(trace, end - span / 2 + 0.002)).toBe(0);
    expect(valueAt(trace, end - span / 2 - 0.002)).toBe(5);
    // A level the signal never reaches: no trigger.
    expect(findTrigger(trace, 5, span, 'rise', 7)).toBeNull();
  });

  it('holds still while time advances within one period', () => {
    const trace = square(5, 50);
    const ends = [4.9, 4.93, 4.96, 5].map((now) => findTrigger(trace, now, span, 'rise', 2.5));
    expect(new Set(ends).size).toBeLessThanOrEqual(2);
  });

  it('has nothing to show without a whole screen round an edge', () => {
    expect(findTrigger({ t: [0, 1, 2, 3], v: [2, 2, 2, 2] }, 3, span, 'rise', 1)).toBeNull();
    expect(findTrigger(square(0.3, 50), 0.3, span, 'rise', 2.5)).toBeNull();
    expect(findTrigger(undefined, 1.5, span, 'rise', 0)).toBeNull();
  });

  it('is turned over with a channel that’s shown upside down', () => {
    const trace = square(5, 50);
    const s: ScopeSet = { timebase: span, voltsPerDiv: 2, trigger: { source: 'CH1', edge: 'rise', mode: 'auto' } };
    expect(triggerOn(s, trace, 5)).toEqual({ source: 'CH1', edge: 'rise', raw: 2.5, level: 2.5 });
    expect(triggerOn({ ...s, flip1: true }, trace, 5)).toEqual({ source: 'CH1', edge: 'fall', raw: 2.5, level: -2.5 });
    // Another channel upside down is nothing to it.
    expect(triggerOn({ ...s, flip2: true }, trace, 5).edge).toBe('rise');
    // Rising through −1 V on the screen is falling through 1 V in the recording.
    const set: ScopeSet = { ...s, flip1: true, trigger: { ...s.trigger!, level: -1 } };
    const { edge, raw, level } = triggerOn(set, trace, 5);
    expect([edge, raw, level]).toEqual(['fall', 1, -1]);
    const middle = findTrigger(trace, 5, span, edge, raw)! - span / 2;
    expect(-valueAt(trace, middle - 0.002)).toBe(-5);
    expect(-valueAt(trace, middle + 0.002)).toBe(-0);
  });
});

describe('scope measurements', () => {
  it('measures a square wave', () => {
    const m = measure(square(1, 50), 0.2, 0.8)!;
    expect(m.max).toBe(5);
    expect(m.min).toBe(0);
    expect(m.pp).toBe(5);
    expect(m.period).toBeCloseTo(0.1, 3);
    expect(m.frequency).toBeCloseTo(10, 1);
    expect(m.duty).toBeCloseTo(0.5, 2);
    expect(m.mean).toBeCloseTo(2.5, 1);
    expect(m.rms).toBeCloseTo(Math.sqrt(12.5), 1);
    expect(formatFrequency(m.frequency)).toBe('10 Hz');
  });

  it("has no period for a signal that doesn't repeat", () => {
    const m = measure({ t: [0, 1], v: [3, 3] }, 0, 1)!;
    expect(m.mean).toBe(3);
    expect(m.period).toBeNaN();
  });

  it('ends before a step that comes just as the screen does', () => {
    // High for the first half of each second, with the steps on the very moments it's asked about.
    const wave: Samples = { t: [0, 0.5, 0.5, 1, 1, 1.5, 1.5, 2, 2, 2.5], v: [4, 4, 0, 0, 4, 4, 0, 0, 4, 4] };
    expect(valueUpTo(wave, 1)).toBe(0);
    expect(valueAt(wave, 1)).toBe(4);
    expect(valueUpTo(wave, 0.7)).toBe(0);
    expect(measure(wave, 1, 1.5)).toMatchObject({ min: 4, max: 4, mean: 4 });
    expect(measure(wave, 1, 2)).toMatchObject({ mean: 2, rms: Math.sqrt(8) });
  });

  it('finds how fast it is from its falls, with only one rise on the screen', () => {
    // What Auto leaves for some: two turns, with the trigger in the middle and a rise at either edge.
    const wave: Samples = { t: [], v: [] };
    for (let k = 0; k <= 400; k++) addSample(wave, k / 100, Math.sin((2 * Math.PI * k) / 100), 1e-6);
    const m = measure(wave, 1, 3)!;
    expect(m.frequency).toBeCloseTo(1, 6);
    expect(m.duty).toBeCloseTo(0.5, 6);
    // High a fifth of the time: down at 0.2, 1.2 and up at 1.
    const pulse: Samples = { t: [0, 0.2, 0.2, 1, 1, 1.2, 1.2, 2, 2], v: [1, 1, 0, 0, 1, 1, 0, 0, 1] };
    expect(measure(pulse, 0.1, 1.9)).toMatchObject({ period: 1, duty: expect.closeTo(0.2, 6) });
  });

  it('has no steady part left once AC coupled', () => {
    const m = acCoupled(measure(square(1, 50), 0.2, 0.8)!);
    expect(m.mean).toBe(0);
    expect(m.max).toBeCloseTo(2.5, 1);
    expect(m.min).toBeCloseTo(-2.5, 1);
    expect(m.rms).toBeCloseTo(2.5, 1);
    expect(m.pp).toBe(5);
  });

  it('has an average and an RMS that don’t wander with how much of a turn is on the screen', () => {
    const wave: Samples = { t: [], v: [] };
    for (let k = 0; k <= 640; k++) addSample(wave, k / 64, 1 + 2 * Math.sin((2 * Math.PI * k) / 64), 1e-6);
    let wandered = 0;
    for (const start of [1, 1.2, 1.5, 1.8]) {
      const m = measureScreen(wave, start, start + 2.4)!;
      expect(m.mean).toBeCloseTo(1, 3);
      expect(m.rms).toBeCloseTo(Math.sqrt(3), 2);
      expect(m.max).toBeCloseTo(3, 2);
      expect(m.frequency).toBeCloseTo(1, 3);
      wandered = Math.max(wandered, Math.abs(measure(wave, start, start + 2.4)!.mean - 1));
    }
    expect(wandered).toBeGreaterThan(0.1);
    // With no whole turn on it, it goes by all of the screen.
    expect(measureScreen(wave, 1, 1.5)).toEqual(measure(wave, 1, 1.5));
  });

  it('measures the way up a channel is shown', () => {
    const m = measure(square(1, 50), 0.2, 0.8)!;
    const over = flipped({ ...m, duty: 0.3 });
    expect(over).toMatchObject({ min: -5, max: -0, pp: 5, mean: -m.mean, rms: m.rms, duty: 0.7 });
    expect(acCoupled(over).max).toBeCloseTo(2.5, 1);
  });

  it('says 1 V and 1 ms for a hair under them', () => {
    expect(formatVolts(0.99999)).toBe('1 V');
    expect(formatVolts(0.999)).toBe('999 mV');
    expect([0.99999, 0.00099999, 0.00000099999].map((t) => formatTime(t))).toEqual(['1 s', '1 ms', '1 µs']);
    expect([0.000999, 0.001, 0.0000005].map((t) => formatTime(t))).toEqual(['999 µs', '1 ms', '500 ns']);
  });

  it('sets every channel with a signal, and moves the trigger to one that has', () => {
    const wave = square(3, 5);
    const small: Samples = { t: wave.t, v: wave.v.map((v) => v / 10) };
    const s: ScopeSet = {
      timebase: 1,
      voltsPerDiv: 5,
      offset1: 2,
      trigger: { source: 'CH1', edge: 'fall', mode: 'normal' },
    };
    expect(autoSettings(s, {}, 3)).toBeNull();
    const both: ScopeDoc = { id: 'o', x: 0, z: 0, ...s };
    setScopeSettings(both, autoSettings(s, { CH1: wave, CH2: small }, 3)!);
    expect(both).toEqual({
      ...{ id: 'o', x: 0, z: 0, timebase: 0.02, voltsPerDiv: 2, voltsPerDiv2: 0.2 },
      trigger: { source: 'CH1', edge: 'fall', mode: 'normal' },
    });
    expect(autoSettings(s, { CH2: small }, 3)!.trigger!.source).toBe('CH2');
    // The one it's on is left alone while that has a signal.
    const second: ScopeSet = { ...s, trigger: { ...s.trigger!, source: 'CH2' } };
    expect(autoSettings(second, { CH1: wave, CH2: small }, 3)!.trigger!.source).toBe('CH2');
    // Showing frequencies, it has them go far enough for the harmonics.
    const shows: ScopeSet = { ...s, fft: { source: 'CH1', top: 100 } };
    expect(autoSettings(shows, { CH1: wave }, 3)!.fft).toEqual({ top: 1000 });
  });

  it('fits the ripple of an AC coupled channel, not what it’s on, either way up', () => {
    const ripple: Samples = { t: [], v: [] };
    for (let k = 0; k <= 640; k++) addSample(ripple, k / 200, 12 + 0.3 * Math.sin((2 * Math.PI * k) / 64), 1e-6);
    for (const channels of [{}, { channels: 4 }] as const)
      for (const flip2 of [false, true]) {
        const s: ScopeSet = { timebase: 1, voltsPerDiv: 5, ...channels, flip2 };
        expect(autoSettings(s, { CH2: ripple }, 3)).toMatchObject({ voltsPerDiv2: 5, offset2: 0 });
        expect(autoSettings({ ...s, ac2: true }, { CH2: ripple }, 3)).toMatchObject({ voltsPerDiv2: 0.1, offset2: 0 });
      }
  });

  it('gives each of four channels a share of the screen, whichever way up it is', () => {
    const wave = square(3, 5);
    const down: Samples = { t: wave.t, v: wave.v.map((v) => -3 * v) };
    const s: ScopeSet = { timebase: 1, voltsPerDiv: 5, channels: 4, flip3: true, ac4: true };
    const traces = { CH1: wave, CH3: down, CH4: wave };
    const set: ScopeDoc = { id: 'o', x: 0, z: 0, ...s };
    setScopeSettings(set, autoSettings(s, traces, 3)!);
    const bands = (['CH1', 'CH3', 'CH4'] as const).map((name) => {
      const { voltsPerDiv, offset, flipped: over, ac } = channelOf(set, name);
      const m = measure(traces[name], 1, 3)!;
      const ends = [m.min, m.max].map((v) => ((ac ? v - m.mean : v) * (over ? -1 : 1)) / voltsPerDiv + offset);
      return [Math.min(offset, ...ends), Math.max(offset, ...ends)];
    });
    bands.forEach(([low, high]) => {
      expect(low).toBeGreaterThan(-4);
      expect(high).toBeLessThan(4);
      expect(high - low).toBeGreaterThan(0.8);
    });
    expect(bands[0][0]).toBeGreaterThan(bands[1][1]);
    expect(bands[1][0]).toBeGreaterThan(bands[2][1]);
    // On its own a channel has all of it, in the middle.
    expect(autoSettings(s, { CH3: wave }, 3)).toMatchObject({ voltsPerDiv3: 2, offset3: 0 });
  });

  it('picks settings that show about three cycles and fit the swing', () => {
    const a = autoset(square(3, 5), 3)!;
    expect(a.voltsPerDiv).toBe(2);
    expect(a.timebase).toBe(0.02);
    expect(a.level).toBe(2.5);
  });
});
