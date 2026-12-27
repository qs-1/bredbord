// What the phone app's card shows for a selected board, bench instrument or wire:
// its title, reference, a live reading and its settings, in the same `DeskOption` rows a part's use.
// The app sends a setting back as `{ type: 'option', id, value }`, applied by `applyBench` below.

import type { SceneSync } from './app/scene-sync';
import type { Simulation } from './app/simulation';
import type { Store } from './app/store';
import type { Tools } from './app/tools/tools';
import { canTurn, isRailStrip, pieceOf, RAIL_HOLES, railStrip } from './engine/breadboard';
import type { Id } from './engine/circuit';
import { breadboardsNumbered } from './engine/desk-boards';
import { GENERATOR_RANGE, isRecorded, isSound, WAVE_NAMES, WAVES, wavesOf } from './engine/generator';
import { generatorWave } from './app/tools/edits';
import { isMeterMode, meterDisplay, METER_MODES, MODE_NAMES } from './engine/meter';
import {
  channelChange,
  channelNumber,
  channelOf,
  channelsOf,
  DEFAULT_TRIGGER,
  formatFrequency,
  formatTime,
  formatVolts,
  SCOPE_LEVEL_MAX,
  SCOPE_SPANS,
  SCOPE_TIMEBASES,
  SCOPE_VOLTS_PER_DIV,
  scopeName,
  usualFft,
  type ChannelSet,
  type ScopeChannel,
} from './engine/scope';
import { formatStrength } from './engine/spectrum';
import type { DeskOption } from './embed-options';
import { generatorRef, meterRef, scopeRef, supplyRef, wireRef } from './ui/refs';

export interface BenchDeps {
  store: Store;
  sim: Simulation;
  sync: SceneSync;
  tools: Tools;
}

export interface BenchCard {
  title: string;
  ref: string;
  /** A live line, as the part card's reading. */
  reading: string;
  options: DeskOption[];
  /** Whether Rotate and Delete apply (a rail on its own turns; everything here can be deleted). */
  rotate: boolean;
}

const BOARD_TITLE: Record<string, string> = {
  bb830: 'Full breadboard',
  'core-bb830': 'Full breadboard, no rails',
  bb400: 'Half breadboard',
  'core-bb400': 'Half breadboard, no rails',
  mini: 'Mini breadboard',
};

const choices = <T>(list: readonly T[], label: (v: T) => string): DeskOption['choices'] =>
  list.map((v) => ({ value: String(v), label: label(v) }));

const amps = (a: number): string => (a < 1 ? `${(a * 1000).toFixed(0)} mA` : `${a.toFixed(2)} A`);

/** The card for what's selected, if it's a board, an instrument or a wire; null for a part or nothing. */
export function benchOf(kind: string, id: Id, deps: BenchDeps): BenchCard | null {
  const { store, sim, sync } = deps;
  const doc = store.doc;
  switch (kind) {
    case 'board': {
      const type = doc.boards.find((b) => b.id === id)?.type ?? 'bb830';
      const strip = railStrip(type);
      const name = isRailStrip(type) ? 'Power rail' : (BOARD_TITLE[type] ?? 'Breadboard');
      const many = breadboardsNumbered(doc) && !isRailStrip(type);
      const options: DeskOption[] = [];
      if (strip) {
        const steps: number[] = [];
        for (let h = RAIL_HOLES.min; h <= RAIL_HOLES.max; h += RAIL_HOLES.step) steps.push(h);
        options.push({
          id: 'holes',
          label: 'Holes a row',
          choices: choices(steps, String),
          current: String(strip.holes),
        });
      }
      const piece = pieceOf(type);
      if (piece && piece.piece !== 'core' && piece.parent !== 'bb830-split')
        options.push({
          id: 'railsize',
          label: 'Size',
          choices: [
            { value: 'bb830', label: 'Full' },
            { value: 'bb400', label: 'Half' },
          ],
          current: piece.parent === 'bb400' ? 'bb400' : 'bb830',
        });
      let reading = '';
      if (type === 'core-bb830') reading = 'No power rails';
      else if (!strip && piece?.piece === 'core') {
        const off = doc.boards.filter((b) => b.on === id).length;
        if (off < 2) reading = off === 1 ? 'One rail off' : 'Rails off';
      }
      return {
        title: many ? `${name} ${sync.boardNumber(id)}` : name,
        ref: '',
        reading,
        options,
        rotate: !!strip || canTurn(type),
      };
    }
    case 'supply': {
      const s = doc.supplies?.find((x) => x.id === id);
      if (!s) return null;
      let reading = 'Off';
      if (sim.isOn && !s.off) {
        const r = sim.result.supplies.get(id);
        reading = r ? `${r.volts.toFixed(2)} V, ${amps(r.amps)}` : 'Not wired';
      }
      return {
        title: 'Bench supply',
        ref: supplyRef(doc, id),
        reading,
        rotate: false,
        options: [
          {
            id: 'volts',
            label: 'Voltage',
            look: 'number',
            number: { value: s.volts, min: 0, max: 30, step: 0.1, unit: 'V' },
            choices: [],
            current: String(s.volts),
          },
          {
            id: 'limit',
            label: 'Limit',
            look: 'number',
            number: { value: s.limit, min: 0.1, max: 5, step: 0.05, unit: 'A' },
            choices: [],
            current: String(s.limit),
          },
          {
            id: 'output',
            label: 'Output',
            choices: [
              { value: '1', label: 'On' },
              { value: '0', label: 'Off' },
            ],
            current: s.off ? '0' : '1',
          },
        ],
      };
    }
    case 'meter': {
      const m = doc.meters?.find((x) => x.id === id);
      if (!m) return null;
      let reading = 'Off';
      if (m.mode !== 'off') {
        const d = meterDisplay(m.mode, sim.meterInputs(m));
        reading = d ? `${d.text.trim()} ${d.unit}${d.flags?.beep ? ', connected' : ''}`.trim() : '';
        if ((m.mode === 'acv' || m.mode === 'hz') && !sim.isOn) reading = 'Power off';
      }
      return {
        title: 'Multimeter',
        ref: meterRef(doc, id),
        reading,
        rotate: false,
        options: [{ id: 'mode', label: 'Mode', choices: choices(METER_MODES, (x) => MODE_NAMES[x]), current: m.mode }],
      };
    }
    case 'scope': {
      const s = doc.scopes?.find((x) => x.id === id);
      if (!s) return null;
      const state = sync.scopes.runState(id);
      const running = state === 'run';
      const trigger = s.trigger ?? DEFAULT_TRIGGER;
      const { fft } = s;
      const channels = channelsOf(s);
      const names = channels.map((name) => ({ value: name, label: `Channel ${channelNumber(name)}` }));
      /** What's on its screen in a line: the wave its trigger is on, or the strongest frequency. */
      const seen = (): string => {
        if (!sim.isOn) return '';
        const peak = fft && sync.scopes.peak(id);
        if (fft) return peak ? `${formatFrequency(peak.hz)}, ${formatStrength(peak.rms, !!fft.volts)}` : '';
        const m = sync.scopes.measurements(id)?.[trigger.source];
        if (!m) return '';
        return `${Number.isFinite(m.frequency) ? `${formatFrequency(m.frequency)}, ` : ''}${formatVolts(m.rms)} RMS`;
      };
      const reading = state === 'stop' ? 'Stopped' : state === 'single' ? 'Waiting for a trigger' : seen();
      const pick = (option: string, label: string, choices: DeskOption['choices'], current: string): DeskOption => ({
        id: option,
        label,
        choices,
        current,
      });
      /** One thing that each channel has or hasn't: a row of its own for each would fill the card. */
      const each = (option: string, label: string, has: (c: ChannelSet) => boolean): DeskOption => ({
        ...pick(option, label, [], ''),
        look: 'toggles',
        choices: channels.map((name, i) => ({ value: String(i), label: String(channelNumber(name)) })),
        current: String(channels.reduce((bits, name, i) => bits + (has(channelOf(s, name)) ? 1 << i : 0), 0)),
      });
      return {
        title: scopeName(s),
        ref: scopeRef(doc, id),
        reading,
        rotate: false,
        options: [
          {
            id: 'scope',
            label: '',
            look: 'buttons',
            choices: [
              { value: 'run', label: running ? 'Stop' : 'Run' },
              { value: 'single', label: 'Single' },
              { value: 'auto', label: 'Auto' },
            ],
            current: '',
          },
          pick(
            'shows',
            'Screen shows',
            [
              { value: 'waves', label: 'Waves' },
              { value: 'fft', label: 'Frequencies' },
            ],
            fft ? 'fft' : 'waves',
          ),
          ...(fft
            ? [
                pick('fftsource', 'Signal from', names, fft.source),
                pick('ffttop', 'Up to', choices(SCOPE_SPANS, formatFrequency), String(fft.top)),
                pick(
                  'fftaxis',
                  'Across',
                  [
                    { value: 'linear', label: 'Linear' },
                    { value: 'log', label: 'Log' },
                  ],
                  fft.log ? 'log' : 'linear',
                ),
                pick(
                  'fftheight',
                  'Height',
                  [
                    { value: 'db', label: 'dBV' },
                    { value: 'volts', label: 'Volts' },
                  ],
                  fft.volts ? 'volts' : 'db',
                ),
              ]
            : [
                pick(
                  'timebase',
                  'Time',
                  choices(SCOPE_TIMEBASES, (v) => `${formatTime(v / 10)}/div`),
                  String(s.timebase),
                ),
              ]),
          ...channels.map((name) => {
            const { on, voltsPerDiv } = channelOf(s, name);
            return pick(
              `ch${channelNumber(name)}`,
              `Channel ${channelNumber(name)}`,
              [{ value: 'off', label: 'Off' }, ...choices(SCOPE_VOLTS_PER_DIV, (v) => `${formatVolts(v)}/div`)],
              on ? String(voltsPerDiv) : 'off',
            );
          }),
          pick('source', 'Trigger on', names, trigger.source),
          pick(
            'edge',
            'Edge',
            [
              { value: 'rise', label: 'Rising' },
              { value: 'fall', label: 'Falling' },
            ],
            trigger.edge,
          ),
          {
            id: 'level',
            label: 'Level',
            look: 'number',
            number: {
              value: deps.tools.scopeLevel(id),
              min: -SCOPE_LEVEL_MAX,
              max: SCOPE_LEVEL_MAX,
              step: 0.1,
              unit: 'V',
              reset: 'Middle',
            },
            choices: [],
            current: '',
          },
          pick(
            'trigmode',
            'No trigger',
            [
              { value: 'auto', label: 'Keep drawing' },
              { value: 'normal', label: 'Wait' },
            ],
            trigger.mode === 'normal' ? 'normal' : 'auto',
          ),
          each('ac', 'AC coupling', (c) => c.ac),
          each('flip', 'Upside down', (c) => c.flipped),
        ],
      };
    }
    case 'generator': {
      const g = doc.generators?.find((x) => x.id === id);
      if (!g) return null;
      const number = (key: 'hz' | 'volts' | 'offset' | 'speed', label: string, unit: string): DeskOption => {
        const [min, max] = GENERATOR_RANGE[key];
        const value = g[key] ?? 1;
        const look = { value, min, max, step: key === 'hz' ? 1 : key === 'speed' ? 0.05 : 0.1, unit };
        return { id: key, label, look: 'number', number: look, choices: [], current: String(value) };
      };
      return {
        title: 'Signal generator',
        ref: generatorRef(doc, id),
        reading:
          g.off || !sim.isOn
            ? 'Off'
            : `${formatVolts(g.offset - g.volts / 2)} to ${formatVolts(g.offset + g.volts / 2)}`,
        rotate: false,
        options: [
          { id: 'wave', label: 'Wave', choices: choices(wavesOf(g), (w) => WAVE_NAMES[w]), current: g.wave },
          ...(isRecorded(g.wave) ? [number('speed', 'Speed', '×')] : []),
          ...(isSound(g.wave) ? [] : [number('hz', 'Frequency', 'Hz')]),
          number('volts', 'Peak to peak', 'V'),
          number('offset', 'Offset', 'V'),
          {
            id: 'output',
            label: 'Output',
            choices: [
              { value: '1', label: 'On' },
              { value: '0', label: 'Off' },
            ],
            current: g.off ? '0' : '1',
          },
        ],
      };
    }
    case 'wire':
      return { title: 'Wire', ref: wireRef(doc, id), reading: '', options: [], rotate: false };
    default:
      return null;
  }
}

/** A setting from the app's card for the selected board or instrument. `value` 'reset' on a number puts it back to automatic. */
export function applyBench(kind: string, id: Id, option: string, value: string, deps: BenchDeps): void {
  const { tools: t } = deps;
  const n = Number(value);
  const num = Number.isFinite(n);
  switch (`${kind}:${option}`) {
    case 'board:holes':
      if (num) t.setRailHoles(id, n);
      return;
    case 'board:railsize':
      if (value === 'bb830' || value === 'bb400') t.setRailSize(id, value);
      return;
    case 'supply:volts':
      if (num) t.setSupply(id, { volts: Math.min(30, Math.max(0, n)) }, true);
      return;
    case 'supply:limit':
      if (num) t.setSupply(id, { limit: Math.min(5, Math.max(0.1, n)) }, true);
      return;
    case 'supply:output':
      return t.setSupply(id, { off: value !== '1' }, true);
    case 'generator:wave': {
      const wave = WAVES.find((w) => w === value);
      const g = deps.store.doc.generators?.find((x) => x.id === id);
      if (wave && g) t.setGenerator(id, generatorWave(g, wave), true);
      return;
    }
    case 'generator:hz':
    case 'generator:speed':
    case 'generator:volts':
    case 'generator:offset':
      if (num) t.setGenerator(id, { [option]: n }, true);
      return;
    case 'generator:output':
      return t.setGenerator(id, { off: value !== '1' }, true);
    case 'meter:mode':
      if (isMeterMode(value)) t.setMeter(id, value);
      return;
    case 'scope:scope':
      if (value === 'run' || value === 'single' || value === 'auto') t.pressScope(id, value);
      return;
    case 'scope:timebase':
      if (num) t.setScope(id, { timebase: n });
      return;
    case 'scope:shows': {
      const s = deps.store.doc.scopes?.find((x) => x.id === id);
      if (s) t.setScope(id, { fft: value === 'fft' ? usualFft(s) : undefined });
      return;
    }
    case 'scope:ffttop':
      if (num) t.setScope(id, { fft: { top: n } });
      return;
    case 'scope:fftaxis':
      return t.setScope(id, { fft: { log: value === 'log' } });
    case 'scope:fftheight':
      return t.setScope(id, { fft: { volts: value === 'volts' } });
    case 'scope:ch1':
    case 'scope:ch2':
    case 'scope:ch3':
    case 'scope:ch4': {
      const name = option.toUpperCase() as ScopeChannel;
      if (value === 'off') return t.setScope(id, channelChange(name, { on: false }));
      if (num) t.setScope(id, channelChange(name, { on: true, voltsPerDiv: n }));
      return;
    }
    case 'scope:source':
    case 'scope:fftsource':
    case 'scope:ac':
    case 'scope:flip': {
      const s = deps.store.doc.scopes?.find((x) => x.id === id);
      const names = s ? channelsOf(s) : [];
      const source = names.find((name) => name === value);
      if (option === 'source' && source) t.setScope(id, { trigger: { source } });
      if (option === 'fftsource' && source) t.setScope(id, { fft: { source } });
      const name = names[n];
      if (!s || !name) return;
      const { ac, flipped } = channelOf(s, name);
      if (option === 'ac') t.setScope(id, channelChange(name, { ac: !ac }));
      if (option === 'flip') t.setScope(id, channelChange(name, { flipped: !flipped }));
      return;
    }
    case 'scope:edge':
      if (value === 'rise' || value === 'fall') t.setScope(id, { trigger: { edge: value } });
      return;
    case 'scope:level':
      if (value === 'reset') return t.pressScope(id, 'level');
      if (num) t.setScope(id, { trigger: { level: Math.min(SCOPE_LEVEL_MAX, Math.max(-SCOPE_LEVEL_MAX, n)) } });
      return;
    case 'scope:trigmode':
      if (value === 'auto' || value === 'normal') t.setScope(id, { trigger: { mode: value } });
      return;
  }
}
