// What the app's card shows for a scope, and what comes back from it.

import { describe, expect, it } from 'vitest';
import type { SceneSync } from '../src/app/scene-sync';
import type { Simulation } from '../src/app/simulation';
import { Store } from '../src/app/store';
import { setScopeSettings } from '../src/app/tools/edits';
import type { Tools } from '../src/app/tools/tools';
import { applyBench, benchOf, type BenchDeps } from '../src/embed-bench';
import { createDoc, type ScopeDoc } from '../src/engine/circuit';
import { channelsOf, type Measurements, type ScopeChange } from '../src/engine/scope';

const wave = { frequency: 1000, rms: 1.4142 } as Measurements;

function card(set: Partial<ScopeDoc> = {}, seen: Partial<Record<string, Measurements | null>> = { CH1: wave }) {
  const doc = createDoc();
  doc.scopes = [{ id: 'o', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2, ...set }];
  const store = new Store(doc);
  const scope = (): ScopeDoc => store.doc.scopes![0];
  const deps = {
    store,
    sim: { isOn: true } as Simulation,
    sync: {
      scopes: { runState: () => 'run', measurements: () => seen, peak: () => ({ hz: 500, rms: 0.1 }) },
    } as unknown as SceneSync,
    tools: {
      scopeLevel: () => 0,
      setScope: (_: string, change: ScopeChange) =>
        store.update((d) => setScopeSettings(d.scopes![0], change), { history: false }),
    } as unknown as Tools,
  } satisfies BenchDeps;
  const shown = () => benchOf('scope', 'o', deps)!;
  const row = (id: string) => shown().options.find((o) => o.id === id);
  return { scope, shown, row, send: (id: string, value: string) => applyBench('scope', 'o', id, value, deps) };
}

describe('a scope’s card in the app', () => {
  it('has a row for each channel it has, and one each for AC and for which are upside down', () => {
    for (const [set, title] of [
      [{}, 'Oscilloscope'],
      [{ channels: 4 }, 'Four-channel oscilloscope'],
    ] as const) {
      const { shown, row } = card({ ...set, ac2: true });
      const names = channelsOf(set);
      expect(shown().title).toBe(title);
      expect(names.map((_, i) => row(`ch${i + 1}`)?.current)).toEqual(names.map(() => '2'));
      expect(row('source')!.choices.map((c) => c.value)).toEqual(names);
      expect(row('ac')).toMatchObject({ look: 'toggles', current: '2' });
      expect(row('ac')!.choices).toHaveLength(names.length);
      expect(new Set(shown().options.map((o) => o.id)).size).toBe(shown().options.length);
    }
    expect(card().row('ch3')).toBeUndefined();
  });

  it('sends back what each of them sets', () => {
    const { scope, row, send } = card({ channels: 4 });
    send('ch3', '20');
    send('ch4', 'off');
    send('ac', '2');
    send('flip', '0');
    send('source', 'CH4');
    send('level', '-75');
    expect(scope()).toMatchObject({ voltsPerDiv3: 10, wide3: true, off4: true, ac3: true, flip1: true });
    expect(scope().trigger).toMatchObject({ source: 'CH4', level: -75 });
    expect([row('ch3')!.current, row('ch4')!.current, row('ac')!.current, row('flip')!.current]).toEqual([
      '20',
      'off',
      '4',
      '1',
    ]);
    send('ac', '2');
    send('ch4', '5');
    expect(scope()).not.toHaveProperty('ac3');
    expect(scope()).not.toHaveProperty('off4');
    // Of a channel it hasn't got, nothing.
    const was = structuredClone(scope());
    send('source', 'CH9');
    send('flip', '7');
    expect(scope()).toEqual(was);
  });

  it('changes over to frequencies and back, with their settings in place of the time', () => {
    const { scope, row, send } = card();
    expect(row('shows')!.current).toBe('waves');
    expect(row('ffttop')).toBeUndefined();
    send('shows', 'fft');
    expect(row('timebase')).toBeUndefined();
    for (const [id, value] of [
      ['fftsource', 'CH2'],
      ['ffttop', '5000'],
      ['fftaxis', 'log'],
      ['fftheight', 'volts'],
    ]) {
      send(id, value);
      expect(row(id)!.current).toBe(value);
      expect(row(id)!.choices.map((c) => c.value)).toContain(value);
    }
    expect(scope().fft).toEqual({ source: 'CH2', top: 5000, log: true, volts: true });
    send('shows', 'waves');
    expect(scope()).not.toHaveProperty('fft');
    expect(row('timebase')).toBeDefined();
  });

  it('says in a line how fast its trigger’s signal is and its RMS, or the strongest frequency', () => {
    expect(card().shown().reading).toBe('1 kHz, 1.41 V RMS');
    const second = { trigger: { source: 'CH2', edge: 'rise', mode: 'auto' } } as const;
    expect(card(second, { CH1: wave, CH2: { ...wave, frequency: NaN } }).shown().reading).toBe('1.41 V RMS');
    expect(card(second).shown().reading).toBe('');
    expect(card({ fft: { source: 'CH1', top: 1000 } }).shown().reading).toBe('500 Hz, −20.0 dBV');
  });
});
