// The scopes as they stand on the desk: every knob and key on their fronts does something, whichever of the two it is,
// and what's on their screens is worked out from what they were given.

import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { scopeKeyChange, setScopeSettings } from '../src/app/tools/edits';
import type { ScopeDoc } from '../src/engine/circuit';
import { addSample, isScopeKnob, softKeys, terminalsOf, type Samples } from '../src/engine/scope';
import type { ScopeLayer } from '../src/view/scope';
import { usePage } from './helpers/page';

beforeAll(usePage);

const two: ScopeDoc = { id: 'o', x: 30, z: -90, timebase: 0.01, voltsPerDiv: 2 };
const four: ScopeDoc = { ...two, channels: 4 };
const fft = { source: 'CH1', top: 5000 } as const;

async function layer(...docs: ScopeDoc[]): Promise<ScopeLayer> {
  const { ScopeLayer } = await import('../src/view/scope');
  const scopes = new ScopeLayer();
  scopes.update(docs);
  scopes.updateMatrixWorld(true);
  return scopes;
}

/** What a click on each knob and key of its front does, clicked from straight in front of it. */
function controls(scopes: ScopeLayer): Set<string> {
  const found = new Set<string>();
  scopes.traverse((o) => {
    if (!o.userData.control) return;
    const { x, y, z } = o.getWorldPosition(new THREE.Vector3());
    const ray = new THREE.Ray(new THREE.Vector3(x, y, z + 400), new THREE.Vector3(0, 0, -1));
    const { control } = scopes.pick(ray) ?? {};
    expect(control, o.userData.control).toBeTruthy();
    found.add(control!);
  });
  return found;
}

/** A sine of 1 kHz, 1 V RMS over 1 V, for this long. */
function sine(seconds: number): Samples {
  const trace: Samples = { t: [], v: [] };
  for (let k = 0; k <= seconds * 64_000; k++)
    addSample(trace, k / 64_000, 1 + Math.SQRT2 * Math.sin((2 * Math.PI * k) / 64), 1e-6);
  return trace;
}

describe('a scope on the desk', () => {
  it('has a front with every control it should and nothing that does nothing', async () => {
    const run = ['run', 'single', 'auto', 'fft', 'time', 'level'];
    const vertical = ['volts1', 'volts2', 'position1', 'position2', 'channel1', 'channel2'];
    const shared = ['volts', 'position', 'channel1', 'channel2', 'channel3', 'channel4', 'modeAuto', 'modeNormal'];
    for (const [doc, own] of [
      [two, vertical],
      [four, shared],
    ] as const)
      for (const set of [doc, { ...doc, fft }]) {
        const soft = softKeys(set).map((k) => k.key);
        expect(controls(await layer(set))).toEqual(new Set([...run, ...own, ...soft]));
      }
    // Each key changes something, from one setting or the other.
    for (const key of controls(await layer(four))) {
      if (isScopeKnob(key) || ['run', 'single', 'auto'].includes(key)) continue;
      const after = (doc: ScopeDoc): ScopeDoc => {
        const s = structuredClone(doc);
        setScopeSettings(s, scopeKeyChange(s, key as Parameters<typeof scopeKeyChange>[1], 1));
        return s;
      };
      const normal: ScopeDoc = { ...four, trigger: { source: 'CH1', edge: 'rise', mode: 'normal' } };
      expect([after(four), after(normal)], key).not.toEqual([four, normal]);
    }
  });

  it('has a lead’s end at each of its sockets, and none where there’s no socket', async () => {
    for (const doc of [two, four]) {
      const scopes = await layer(doc);
      for (const [name, at] of Object.entries(terminalsOf(doc)))
        expect(scopes.post(doc, name as 'GND')).toEqual(new THREE.Vector3(doc.x + at.x, at.y, doc.z + at.z));
    }
    expect((await layer(two)).post(two, 'CH3')).toBeNull();
  });

  it('is made again if another circuit’s of the same name is the other kind', async () => {
    const scopes = await layer(two);
    expect(controls(scopes)).not.toContain('channel3');
    scopes.update([four]);
    scopes.updateMatrixWorld(true);
    expect(controls(scopes)).toContain('channel3');
    expect(scopes.children).toHaveLength(1);
  });

  it('measures each channel the way up it’s shown, and the strongest frequency', async () => {
    const doc: ScopeDoc = { ...four, flip3: true, ac4: true, off2: true };
    const scopes = await layer(doc);
    const wave = sine(0.3);
    const shown = { on: true, paused: false, time: 0.3, traces: { CH1: wave, CH2: wave, CH3: wave, CH4: wave } };
    scopes.show('o', { ...shown, wired: { GND: true, CH1: true, CH2: true, CH3: true, CH4: true } });
    const m = scopes.measurements('o')!;
    expect(m.CH1!.mean).toBeCloseTo(1, 3);
    expect(m.CH1!.rms).toBeCloseTo(Math.SQRT2, 2);
    expect(m.CH2).toBeNull();
    expect(m.CH3!.mean).toBeCloseTo(-1, 3);
    expect(m.CH4!.mean).toBe(0);
    expect(m.CH4!.rms).toBeCloseTo(1, 2);
    expect(scopes.peak('o')).toBeNull();
    scopes.update([{ ...doc, fft: { ...fft, source: 'CH3' } }]);
    expect(scopes.peak('o')).toEqual({ hz: expect.closeTo(1000, 1), rms: expect.closeTo(1, 2) });
    scopes.show('o', { ...shown, on: false });
    expect(scopes.peak('o')).toBeNull();
  });

  it('holds enough when it’s stopped to show the frequencies, and still knows what was read too thinly', async () => {
    const scopes = await layer(two);
    const wave = sine(0.3);
    const wired = { GND: true, CH1: true };
    scopes.show('o', { on: true, paused: false, time: 0.3, traces: { CH1: wave }, wired });
    scopes.toggleRun('o');
    // What's recorded after that is nothing to it.
    const later = { t: [...wave.t, 0.3, 1], v: [...wave.v, 9, 9] };
    scopes.show('o', { on: true, paused: false, time: 1, traces: { CH1: later }, wired });
    scopes.update([{ ...two, fft }]);
    expect(scopes.measurements('o')!.CH1!.max).toBeLessThan(3);
    expect(scopes.peak('o')).toEqual({ hz: expect.closeTo(1000, 2), rms: expect.closeTo(1, 2) });
    const thin = await layer({ ...two, fft });
    const mark = 0.299;
    // Too little since then for there to be any telling, up to so few hertz.
    thin.show('o', { on: true, paused: false, time: 0.3, traces: { CH1: { ...wave, closeFrom: mark } }, wired });
    thin.toggleRun('o');
    expect(thin.peak('o')).toBeNull();
    expect(thin.measurements('o')!.CH1!.lasted).toBeLessThan(0.0011);
  });

  it('shows a fast signal’s frequencies whatever its trigger waits for, and those of what one trigger caught', async () => {
    const wired = { GND: true, CH1: true, CH2: true };
    const on = { on: true, paused: false, time: 0.3, wired };
    // CH1 last went up 40 ms ago, and only the last 5 ms of CH2 have been read closely.
    const slow: Samples = { t: [0, 0.2, 0.2, 0.26, 0.26, 0.3], v: [0, 0, 5, 5, 0, 0] };
    const traces = { CH1: slow, CH2: { ...sine(0.3), closeFrom: 0.295 } };
    const set = { ...two, fft: { source: 'CH2', top: 20_000 } } as const;
    for (const mode of ['auto', 'normal'] as const) {
      const scopes = await layer({ ...set, trigger: { source: 'CH1', edge: 'rise', mode } });
      scopes.show('o', { ...on, traces });
      expect(scopes.peak('o'), mode).toEqual({ hz: expect.closeTo(1000, 0), rms: expect.closeTo(1, 1) });
    }
    // A burst with nothing after it: caught by Single, it's still there to look at.
    const burst: Samples = { t: [0, 0.2], v: [0, 0] };
    for (let k = 0; k <= 320; k++) addSample(burst, 0.2 + k / 64_000, Math.sin((2 * Math.PI * k) / 64), 1e-6);
    burst.t.push(0.206, 0.3);
    burst.v.push(0, 0);
    const caught = await layer({ ...set, timebase: 0.01, fft: { source: 'CH1', top: 50_000 } });
    caught.show('o', { ...on, time: 0.1, traces: { CH1: { t: [0, 0.1], v: [0, 0] } } });
    caught.single('o');
    caught.show('o', { ...on, traces: { CH1: burst } });
    expect(caught.runState('o')).toBe('stop');
    expect(caught.peak('o')!.hz).toBeCloseTo(1000, -2);
  });
});
