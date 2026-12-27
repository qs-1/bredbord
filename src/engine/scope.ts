// The bench oscilloscope: its sockets, what its knobs and keys set, and what it makes of what's recorded. There are
// two, one with two channels and one with four in a case of the same size. Which channels a scope has, and where
// each one's settings are kept, is only known here.

import type { ScopeDoc } from './circuit';
import type { HoleSet } from './supply';

type Hole = HoleSet['holes'][number];

/**
 * A compact bench oscilloscope. Its front-panel sockets are ordinary wire endpoints, so a scope
 * observes a circuit without adding a hidden connection to it.
 */
export const SCOPE_SIZE = { x: 180, y: 100, z: 100 } as const;

export const SCOPE_CHANNELS = ['CH1', 'CH2', 'CH3', 'CH4'] as const;
export type ScopeChannel = (typeof SCOPE_CHANNELS)[number];
export type ScopeTerminalName = 'GND' | ScopeChannel;

/** What a scope is set to, wherever it stands. */
export type ScopeSet = Omit<ScopeDoc, 'id' | 'x' | 'z'>;

export const channelsOf = (s: Pick<ScopeDoc, 'channels'>): readonly ScopeChannel[] =>
  SCOPE_CHANNELS.slice(0, s.channels ?? 2);
export const scopeName = (s: Pick<ScopeDoc, 'channels'>): string =>
  s.channels === 4 ? 'Four-channel oscilloscope' : 'Oscilloscope';

/**
 * The inputs, small BNC sockets at the bottom of the control column on the right of the front
 * panel in one row: each channel under its volts-per-division knob, ground between them. Where a wire ends
 * on one is the tip of its socket.
 */
export const SCOPE_TERMINALS = {
  GND: { x: 57.5, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
  CH1: { x: 45.5, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
  CH2: { x: 69.5, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
} as const;
/** With four channels they're one to four with ground first: any closer, and a click could go to the one beside it. */
export const SCOPE4_TERMINALS = {
  GND: { x: 34.3, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
  CH1: { x: 45.9, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
  CH2: { x: 57.5, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
  CH3: { x: 69.1, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
  CH4: { x: 80.7, y: 17.5, z: SCOPE_SIZE.z / 2 + 4 },
} as const;
type Terminals = Partial<Record<ScopeTerminalName, { x: number; y: number; z: number }>>;

/** The sockets on a scope's front, ground first. */
export const terminalsOf = (s: Pick<ScopeDoc, 'channels'>): Terminals =>
  s.channels === 4 ? SCOPE4_TERMINALS : SCOPE_TERMINALS;

export const isScopeTerminal = (hole: string): hole is ScopeTerminalName => Object.hasOwn(SCOPE4_TERMINALS, hole);

/** High-impedance inputs: none of the terminals are electrically joined by the scope itself. */
function holeSet(terminals: Terminals): HoleSet {
  const holes = Object.entries(terminals).map(([name, { x, z }], index): Hole => ({
    index,
    name,
    kind: 'rail',
    col: -1,
    row: -1,
    x,
    z,
    group: index,
  }));
  return { holes, groups: holes.map((_, i) => [i]), hole: (name) => holes.find((h) => h.name === name) };
}
export const SCOPE_HOLES = holeSet(SCOPE_TERMINALS);
export const SCOPE4_HOLES = holeSet(SCOPE4_TERMINALS);
export const holesOf = (s: Pick<ScopeDoc, 'channels'>): HoleSet => (s.channels === 4 ? SCOPE4_HOLES : SCOPE_HOLES);

/* ------------------------------------------------------------------------- settings --- */

/** The screen is ten divisions across and eight up, as on nearly every scope. */
export const SCOPE_DIV_X = 10;
export const SCOPE_DIV_Y = 8;

/**
 * Seconds across the whole screen, in the usual 1-2-5 steps: 1 µs a division up to 1 s a
 * division. (The setting is the time across the screen; the knob reads it per division.)
 */
export const SCOPE_TIMEBASES: readonly number[] = steps125(1e-5, 10);

/** Volts per division, 1-2-5 steps from 50 mV to 20 V. */
export const SCOPE_VOLTS_PER_DIV: readonly number[] = steps125(0.05, 20);
/** The most volts a division every version can read: a wider one is kept as this with `wideN` beside it. */
export const SCOPE_VOLTS_SAVED = 10;
/** How far a trigger's level can go either way: to the edge of the screen at its widest, volts. */
export const SCOPE_LEVEL_MAX = SCOPE_VOLTS_PER_DIV[SCOPE_VOLTS_PER_DIV.length - 1] * (SCOPE_DIV_Y / 2);

/** Hertz at the right edge of the screen while it shows frequencies. */
export const SCOPE_SPANS: readonly number[] = steps125(100, 5e6);

function steps125(from: number, to: number): number[] {
  const out: number[] = [];
  for (let decade = 10 ** Math.floor(Math.log10(from) + 1e-9); decade <= to * 1.0001; decade *= 10) {
    for (const k of [1, 2, 5]) {
      const v = +(decade * k).toPrecision(3);
      if (v >= from * 0.9999 && v <= to * 1.0001) out.push(v);
    }
  }
  return out;
}

/** The setting in `list` nearest to `value` (by ratio), so saved values always land on a step. */
export function nearestStep(list: readonly number[], value: number): number {
  let best = list[0];
  for (const v of list) if (Math.abs(Math.log(v / value)) < Math.abs(Math.log(best / value))) best = v;
  return best;
}

/** One step along `list` from `value`: `by` +1 is the next coarser setting, -1 the next finer. It stops at the ends. */
export function stepSetting(list: readonly number[], value: number, by: number): number {
  const i = list.indexOf(nearestStep(list, value));
  return list[Math.max(0, Math.min(list.length - 1, i + by))];
}

export type TriggerEdge = 'rise' | 'fall';
/**
 * Auto: shows the newest trigger, or the signal as it comes if there's none. Normal: holds the last
 * trigger until another comes. Single: stops on the first trigger after it's armed.
 */
export type TriggerMode = 'auto' | 'normal' | 'single';

export interface ScopeTrigger {
  source: ScopeChannel;
  edge: TriggerEdge;
  /** Volts; unset means the middle of the signal, as a scope's "50 %" button sets it. */
  level?: number;
  mode: TriggerMode;
}

export const DEFAULT_TRIGGER: ScopeTrigger = { source: 'CH1', edge: 'rise', mode: 'auto' };

/** What the screen shows of a signal's frequencies, in place of its wave. */
export interface ScopeFft {
  source: ScopeChannel;
  /** Hertz at the right edge, one of SCOPE_SPANS. */
  top: number;
  /** Each decade as wide as the next, rather than each hertz. */
  log?: true;
  /** How strong in volts, rather than dBV. */
  volts?: true;
}

/** The frequencies it starts with: ten times that of a wave which goes round three times on the screen now. */
export const usualFft = (s: ScopeSet): ScopeFft => ({
  source: (s.trigger ?? DEFAULT_TRIGGER).source,
  top: nearestStep(SCOPE_SPANS, 30 / s.timebase),
});

/* ------------------------------------------------------------------------- channels --- */

/** What one channel is set to. */
export interface ChannelSet {
  voltsPerDiv: number;
  /** Where its 0 V line sits, in divisions above the middle of the screen. */
  offset: number;
  on: boolean;
  /** AC coupling: its average is taken off. */
  ac: boolean;
  /** Upside down on the screen. */
  flipped: boolean;
}

type Numbered = 1 | 2 | 3 | 4;
export const channelNumber = (name: ScopeChannel): Numbered => Number(name[2]) as Numbered;
const VOLTS = { 1: 'voltsPerDiv', 2: 'voltsPerDiv2', 3: 'voltsPerDiv3', 4: 'voltsPerDiv4' } as const;
/** The name one of a channel's other settings is kept under: 'offset3'. */
const kept = <K extends string>(what: K, n: Numbered): `${K}${Numbered}` => `${what}${n}`;

export function channelOf(s: ScopeSet, name: ScopeChannel): ChannelSet {
  const n = channelNumber(name);
  // One that was never given a scale of its own goes by CH1's: the first scopes had one knob for both.
  const own = s[VOLTS[n]] === undefined ? 1 : n;
  const saved = s[VOLTS[own]]!;
  const wide = saved === SCOPE_VOLTS_SAVED && s[kept('wide', own)];
  return {
    voltsPerDiv: wide ? SCOPE_VOLTS_PER_DIV[SCOPE_VOLTS_PER_DIV.length - 1] : saved,
    offset: s[kept('offset', n)] ?? 0,
    on: !s[kept('off', n)],
    ac: !!s[kept('ac', n)],
    flipped: !!s[kept('flip', n)],
  };
}

/** A change to a scope's settings, as they're kept. */
export type ScopeChange = Partial<Omit<ScopeSet, 'trigger' | 'fft'>> & {
  trigger?: Partial<ScopeTrigger>;
  /** Left out what it leaves alone; undefined to show the wave again. */
  fft?: Partial<Omit<ScopeFft, 'log' | 'volts'>> & { log?: boolean; volts?: boolean };
};

/** A change to one channel, as it's kept. */
export function channelChange(name: ScopeChannel, change: Partial<ChannelSet>): ScopeChange {
  const n = channelNumber(name);
  const { voltsPerDiv: volts, offset, on, ac, flipped } = change;
  const out: ScopeChange = {};
  if (volts !== undefined) {
    out[VOLTS[n]] = Math.min(volts, SCOPE_VOLTS_SAVED);
    out[kept('wide', n)] = volts > SCOPE_VOLTS_SAVED;
  }
  if (offset !== undefined) out[kept('offset', n)] = offset;
  if (on !== undefined) out[kept('off', n)] = !on;
  if (ac !== undefined) out[kept('ac', n)] = ac;
  if (flipped !== undefined) out[kept('flip', n)] = flipped;
  return out;
}

/** The channel a four-channel scope's one pair of vertical knobs turns: the last one picked, if it's on. */
export function chosenOf(s: ScopeSet): ScopeChannel {
  const chosen = s.chosen ?? 'CH1';
  return channelOf(s, chosen).on ? chosen : (channelsOf(s).find((name) => channelOf(s, name).on) ?? chosen);
}

/** The knobs on its panel. With two channels each has its own, and with four `volts` and `position` turn the chosen one. */
const KNOBS = ['time', 'level', 'volts', 'position', 'volts1', 'volts2', 'position1', 'position2'] as const;
export type ScopeKnob = (typeof KNOBS)[number];
export const isScopeKnob = (control: string): control is ScopeKnob => KNOBS.includes(control as ScopeKnob);
/** The channel a vertical knob turns; null for the others. */
export function knobChannel(s: ScopeSet, knob: ScopeKnob): ScopeChannel | null {
  if (knob === 'time' || knob === 'level') return null;
  return knob.endsWith('1') ? 'CH1' : knob.endsWith('2') ? 'CH2' : chosenOf(s);
}

/** The scope's keys that change its settings: on its panel, and the soft keys under its screen. */
export type ScopeKey =
  | `${'channel' | 'coupling' | 'flip'}${Numbered}`
  | 'source'
  | 'slope'
  | 'mode'
  | 'modeAuto'
  | 'modeNormal'
  | 'hold'
  | 'fft'
  | 'fftSource'
  | 'fftAxis'
  | 'fftScale';

export type ScopeControl = ScopeKnob | ScopeKey | 'run' | 'single' | 'auto';

export interface SoftKey {
  key: ScopeKey;
  /** What it changes, and what that's set to. */
  name: string;
  value: string;
}

/** What the five keys under the screen do just now, left to right. */
export function softKeys(s: ScopeSet): readonly SoftKey[] {
  const { fft, trigger = DEFAULT_TRIGGER } = s;
  const coupling = (name: ScopeChannel): SoftKey => ({
    key: `coupling${channelNumber(name)}`,
    name: `${name} coupling`,
    value: channelOf(s, name).ac ? 'AC' : 'DC',
  });
  if (fft)
    return [
      { key: 'fftSource', name: 'Signal from', value: fft.source },
      { key: 'fftAxis', name: 'Across', value: fft.log ? 'Log' : 'Linear' },
      { key: 'fftScale', name: 'Height', value: fft.volts ? 'Volts' : 'dBV' },
      coupling(fft.source),
      { key: 'fft', name: 'Screen shows', value: 'Frequencies' },
    ];
  const source: SoftKey = { key: 'source', name: 'Trigger on', value: trigger.source };
  const slope: SoftKey = { key: 'slope', name: 'Slope', value: trigger.edge === 'rise' ? 'Rising' : 'Falling' };
  if (s.channels !== 4)
    return [
      source,
      slope,
      { key: 'mode', name: 'Mode', value: trigger.mode === 'normal' ? 'Normal' : 'Auto' },
      coupling('CH1'),
      coupling('CH2'),
    ];
  // Its panel has keys for the mode. The rest are for the channel its knobs turn.
  const chosen = chosenOf(s);
  return [
    source,
    slope,
    { key: 'hold', name: 'Level', value: trigger.level === undefined ? 'Middle' : formatVolts(trigger.level) },
    coupling(chosen),
    {
      key: `flip${channelNumber(chosen)}`,
      name: `${chosen} upside down`,
      value: channelOf(s, chosen).flipped ? 'Yes' : 'No',
    },
  ];
}

/* -------------------------------------------------------------------------- samples --- */

/**
 * A channel's recording: voltage `v[i]` at time `t[i]`, straight lines in between. A sudden step
 * is two points at the same moment, the value before and the value after.
 */
export interface Samples {
  t: number[];
  v: number[];
  /** The latest reading left out because it hadn't moved from the one before it. */
  held?: { t: number; v: number } | null;
  /** From here on every turn of a wave has been read. Before that it may be too thin to measure. */
  closeFrom?: number;
}

/** Voltages closer than this count as the same reading, so steady stretches cost two points. */
export const SAME_VOLTS = 0.005;

/**
 * Adds a reading. Readings that haven't moved are held back and only written when the voltage
 * moves again, so a flat stretch is just its two ends, and a step comes out square.
 */
export function addSample(trace: Samples, t: number, v: number, same = SAME_VOLTS): void {
  const n = trace.v.length;
  const last = n ? trace.v[n - 1] : undefined;
  if (last !== undefined && (Number.isNaN(v) ? Number.isNaN(last) : Math.abs(v - last) < same)) {
    trace.held = { t, v: last };
    return;
  }
  const held = trace.held;
  trace.held = null;
  if (held && n && held.t > trace.t[n - 1]) {
    trace.t.push(held.t);
    trace.v.push(held.v);
  }
  const m = trace.v.length;
  // A third reading at one moment (a circuit settling) replaces the second: one step per moment.
  if (m >= 2 && trace.t[m - 1] === t && trace.t[m - 2] === t) trace.v[m - 1] = v;
  else {
    trace.t.push(t);
    trace.v.push(v);
  }
}

/**
 * Moments between `from` and `to` (both left out) to read a voltage that moves smoothly at `rate`
 * (1 / its time constant) so its curve draws true: about a dozen a time constant, at most 64.
 */
export function readingsBetween(from: number, to: number, rate: number): number[] {
  if (!(rate > 0) || !(to > from)) return [];
  const n = Math.min(64, Math.ceil((to - from) * rate * 12));
  const out: number[] = [];
  for (let k = 1; k < n; k++) out.push(from + ((to - from) * k) / n);
  return out;
}

/** The index of the last sample at or before `t` (-1 if none). */
export function sampleBefore(trace: Samples, t: number): number {
  let lo = -1;
  let hi = trace.t.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (trace.t[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The voltage at `t`, on the straight line between the samples either side. */
export function valueAt(trace: Samples, t: number): number {
  const i = sampleBefore(trace, t);
  if (i < 0) return NaN;
  if (i + 1 >= trace.t.length) return trace.v[i];
  const t0 = trace.t[i];
  const t1 = trace.t[i + 1];
  if (t1 <= t0) return trace.v[i + 1];
  return trace.v[i] + ((trace.v[i + 1] - trace.v[i]) * (t - t0)) / (t1 - t0);
}

/**
 * The voltage it comes to at `t`: where it steps just then, what it was before. That's the end of a stretch, which a
 * step belongs to the start of the next one of. Taken for what it is after, the stretch would end in a slope.
 */
export function valueUpTo(trace: Samples, t: number): number {
  let i = sampleBefore(trace, t);
  if (i < 0 || trace.t[i] < t) return valueAt(trace, t);
  while (i > 0 && trace.t[i - 1] === t) i--;
  return trace.v[i];
}

/* -------------------------------------------------------------------------- trigger --- */

/** Highest and lowest voltage between `start` and `end`. */
export function extremes(trace: Samples, start: number, end: number): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  const take = (v: number): void => {
    if (!Number.isFinite(v)) return;
    if (v < min) min = v;
    if (v > max) max = v;
  };
  take(valueAt(trace, start));
  take(valueAt(trace, end));
  for (let i = Math.max(0, sampleBefore(trace, start) + 1); i < trace.t.length && trace.t[i] <= end; i++)
    take(trace.v[i]);
  return { min, max };
}

/** The level a trigger set to the middle of the signal uses: halfway between its extremes lately. */
export function autoLevel(trace: Samples, now: number, span: number): number {
  const { min, max } = extremes(trace, now - 2 * span, now);
  return Number.isFinite(min) ? (min + max) / 2 : 0;
}

/**
 * What the trigger looks for. `level` is as the screen has it; `edge` and `raw` are as it's recorded, which for a
 * channel shown upside down is the other way up. With no level set it's the middle of the signal.
 */
export function triggerOn(
  s: ScopeSet,
  trace: Samples | undefined,
  now: number,
): { source: ScopeChannel; edge: TriggerEdge; raw: number; level: number } {
  const { source, edge, level } = s.trigger ?? DEFAULT_TRIGGER;
  const sign = channelOf(s, source).flipped ? -1 : 1;
  const raw = level !== undefined ? level * sign : trace ? autoLevel(trace, now, s.timebase) : 0;
  // Never −0, which a card would show as it is.
  return {
    source,
    edge: sign > 0 ? edge : edge === 'rise' ? 'fall' : 'rise',
    raw: raw + 0,
    level: level ?? raw * sign + 0,
  };
}

/**
 * Where the screen ends, so that the newest crossing of the trigger level in the trigger's
 * direction sits in the middle of the screen with a whole screen of recording round it. Null when
 * there's no such crossing.
 */
export function findTrigger(
  trace: Samples | undefined,
  now: number,
  span: number,
  edge: TriggerEdge,
  level: number,
): number | null {
  if (!trace?.t.length) return null;
  const first = trace.t[0];
  const above = (v: number): boolean => (edge === 'rise' ? v > level : v < level);
  // The trigger point can be no later than half a screen before now.
  let i = sampleBefore(trace, now - span / 2) + 1;
  for (i = Math.min(i, trace.t.length - 1); i > 0; i--) {
    const a = trace.v[i - 1];
    const b = trace.v[i];
    if (!Number.isFinite(a) || !Number.isFinite(b) || above(a) || !above(b)) continue;
    const t0 = trace.t[i - 1];
    const t1 = trace.t[i];
    const at = t1 > t0 ? t0 + ((level - a) / (b - a)) * (t1 - t0) : t1;
    if (at - span / 2 < first) return null;
    if (at + span / 2 <= now + 1e-12) return at + span / 2;
  }
  return null;
}

/* ----------------------------------------------------------------------- measurements --- */

export interface Measurements {
  min: number;
  max: number;
  /** Peak to peak. */
  pp: number;
  /** Average over the screen. */
  mean: number;
  rms: number;
  /** Seconds per cycle, from whole cycles on screen; NaN with fewer than two. */
  period: number;
  frequency: number;
  /** Fraction of each cycle above the middle level. */
  duty: number;
  /** How long it was measured over, seconds: less than asked for where a fast wave was read too thinly. */
  lasted: number;
}

/** What's measured of a signal once its steady part is taken off, as AC coupling does. */
export const acCoupled = (m: Measurements): Measurements => ({
  ...m,
  min: m.min - m.mean,
  max: m.max - m.mean,
  mean: 0,
  rms: Math.sqrt(Math.max(0, m.rms ** 2 - m.mean ** 2)),
});

/** What's measured of a signal shown upside down. */
export const flipped = (m: Measurements): Measurements => ({
  ...m,
  min: -m.max,
  max: -m.min,
  mean: -m.mean,
  duty: 1 - m.duty,
});

/** How a recording goes from `start` to `end`: its extremes, average and RMS. Null if it was on nothing for any of it. */
interface Going extends Pick<Measurements, 'min' | 'max' | 'mean' | 'rms'> {
  /** The voltages at either end, the first reading after the start, and the first that isn't before the end. */
  from: number;
  to: number;
  first: number;
  past: number;
}
function going(trace: Samples, start: number, end: number, strewn = false): Going | null {
  // The recording as straight segments, starting and ending where it's asked about. It isn't copied: a slow time base
  // has hundreds of thousands of readings on it, and every channel is measured each time it's drawn.
  const { t, v } = trace;
  const first = Math.max(0, sampleBefore(trace, start) + 1);
  const [from, to] = [valueAt(trace, start), valueUpTo(trace, end)];
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  let min = from;
  let max = from;
  let area = 0;
  let square = 0;
  let [at, a] = [start, from];
  let i = first;
  for (let last = false; !last; i++) {
    last = i >= t.length || t[i] >= end;
    const next = last ? end : t[i];
    const b = last ? to : v[i];
    if (!Number.isFinite(b)) return null;
    if (b < min) min = b;
    if (b > max) max = b;
    const dt = next - at;
    area += ((a + b) / 2) * dt;
    square += (strewn ? (a * a + b * b) / 2 : (a * a + a * b + b * b) / 3) * dt;
    at = next;
    a = b;
  }
  const span = end - start;
  return { min, max, mean: area / span, rms: Math.sqrt(Math.max(0, square / span)), from, to, first, past: i - 1 };
}

/**
 * What a scope's measure button shows for the stretch on screen: extremes, average, RMS, and the
 * period, frequency and duty cycle from crossings of the middle level (with a little hysteresis, so
 * noise on a slow edge isn't counted as extra cycles).
 */
export function measure(trace: Samples | undefined, start: number, end: number): Measurements | null {
  if (!trace?.t.length || !(end > start)) return null;
  const close = trace.closeFrom ?? start;
  if (close > start && close < end) start = close;
  // With none of it read closely, its readings are strewn all over its swing, and there's no telling how fast it goes.
  const strewn = close >= end;
  const all = going(trace, start, end, strewn);
  if (!all) return null;
  const { min, max, mean, rms, from, to, first, past } = all;

  let period = NaN;
  let duty = NaN;
  const pp = max - min;
  if (pp > 0.05 && !strewn) {
    const mid = (min + max) / 2;
    const band = pp * 0.1;
    // Times the signal goes up through the middle, and down through it, with hysteresis.
    const rises: number[] = [];
    const falls: number[] = [];
    let state: 'low' | 'high' | null = from > mid + band ? 'high' : from < mid - band ? 'low' : null;
    let lastCross = NaN;
    let [at, a] = [start, from];
    for (let i = first; i <= past; i++) {
      const next = i < past ? trace.t[i] : end;
      const b = i < past ? trace.v[i] : to;
      if ((a - mid) * (b - mid) <= 0 && a !== b) lastCross = at + ((mid - a) / (b - a)) * (next - at);
      if (state !== 'high' && b > mid + band) {
        if (state === 'low') rises.push(lastCross);
        state = 'high';
      } else if (state !== 'low' && b < mid - band) {
        if (state === 'high') falls.push(lastCross);
        state = 'low';
      }
      at = next;
      a = b;
    }
    // From one rise to the next is a cycle, and from one fall to the next where only one rise is on the screen.
    const down = rises.length < 2;
    const [marks, others] = down ? [falls, rises] : [rises, falls];
    if (marks.length >= 2) {
      period = (marks[marks.length - 1] - marks[0]) / (marks.length - 1);
      // The share of each that comes before it goes the other way: the time it's high, or from a fall, low.
      let before = 0;
      let cycles = 0;
      let n = 0;
      for (let k = 0; k + 1 < marks.length; k++) {
        while (n < others.length && others[n] <= marks[k]) n++;
        if (n === others.length || others[n] >= marks[k + 1]) continue;
        before += others[n] - marks[k];
        cycles++;
      }
      if (cycles) duty = before / cycles / period;
      if (down) duty = 1 - duty;
    }
  }
  return { min, max, pp, mean, rms, period, frequency: 1 / period, duty, lasted: end - start };
}

/** Where the whole turns that end with a stretch began: a bit of one more would have what's averaged over it wander. */
function turnsFrom(all: Measurements, end: number): number | null {
  const turns = Math.floor(all.lasted / all.period + 1e-9);
  return turns >= 1 ? end - turns * all.period : null;
}

/** What a meter makes of the last `window` seconds, or of as much as there is, over whole turns if it goes up and down. */
export function measureTurns(trace: Samples | undefined, window: number, now: number): Measurements | null {
  if (!trace?.t.length) return null;
  const all = measure(trace, Math.max(now - window, trace.t[0]), now);
  const from = all && turnsFrom(all, now);
  return from === null ? all : measure(trace, from, now);
}

/**
 * What a scope shows for the stretch on screen. Its highest and lowest are anywhere on it, and its average and RMS over
 * whole turns, so they agree with a meter's however many are showing. (How it's found leaves its duty over whole ones.)
 */
export function measureScreen(trace: Samples | undefined, start: number, end: number): Measurements | null {
  const all = measure(trace, start, end);
  const from = all && turnsFrom(all, end);
  const whole = from === null ? null : going(trace!, from, end);
  return all && whole ? { ...all, mean: whole.mean, rms: whole.rms } : all;
}

/** The finest scale that has this many volts fit in so many divisions, or the widest there is. */
const fitting = (volts: number, divisions: number): number =>
  SCOPE_VOLTS_PER_DIV.find((v) => v * divisions >= volts) ?? SCOPE_VOLTS_PER_DIV[SCOPE_VOLTS_PER_DIV.length - 1];

/**
 * Settings that show a signal well, as a scope's Auto button picks them: the volts per division
 * that fit its swing on screen, and the time across that shows about three cycles (or, for a
 * signal that isn't repeating, the latest second).
 */
export function autoset(
  trace: Samples | undefined,
  now: number,
): { timebase: number; voltsPerDiv: number; level: number } | null {
  if (!trace?.t.length) return null;
  const look = Math.min(2, now - trace.t[0]);
  if (!(look > 0)) return null;
  const { min, max } = extremes(trace, now - look, now);
  if (!Number.isFinite(min)) return null;
  // 0 V in the middle: the swing needs to fit in the four divisions above (or below) it.
  const voltsPerDiv = fitting(Math.max(Math.abs(min), Math.abs(max)), (SCOPE_DIV_Y / 2) * 0.9);
  const m = measure(trace, now - look, now);
  const timebase =
    m && Number.isFinite(m.period) ? nearestStep(SCOPE_TIMEBASES, m.period * 3) : nearestStep(SCOPE_TIMEBASES, 1);
  return { timebase, voltsPerDiv, level: (min + max) / 2 };
}

/**
 * What Auto sets a scope to, for the signals on its channels; null with none. The trigger stays on its channel if that
 * has one, and goes to the first that has if not. Four channels in the middle of the screen would lie over one another,
 * so they share its height out.
 */
export function autoSettings(
  s: ScopeSet,
  traces: Partial<Record<ScopeChannel, Samples>>,
  now: number,
): ScopeChange | null {
  const found = channelsOf(s).flatMap((name) => {
    const set = autoset(traces[name], now);
    return set ? [{ name, set }] : [];
  });
  const trigger = s.trigger ?? DEFAULT_TRIGGER;
  const lead = found.find(({ name }) => name === trigger.source) ?? found[0];
  if (!lead) return null;
  const shown = s.channels === 4 ? found.filter(({ name }) => channelOf(s, name).on) : [];
  const height = SCOPE_DIV_Y / Math.max(1, shown.length);
  const channels = channelsOf(s).map((name): ScopeChange => {
    if (!found.some((x) => x.name === name)) return channelChange(name, { offset: 0 });
    const { ac, flipped } = channelOf(s, name);
    const from = Math.max(traces[name]!.t[0], now - 2);
    const { min, max } = extremes(traces[name]!, from, now);
    const rest = ac ? (measure(traces[name], from, now)?.mean ?? (min + max) / 2) : 0;
    const ends = [min - rest, max - rest].map((v) => (flipped ? -v : v));
    const [low, high] = [Math.min(0, ...ends), Math.max(0, ...ends)];
    const at = shown.findIndex((x) => x.name === name);
    // With 0 V in the middle, whichever way it reaches further has half of the screen.
    if (shown.length < 2 || at < 0)
      return channelChange(name, { voltsPerDiv: fitting(Math.max(-low, high), (SCOPE_DIV_Y / 2) * 0.9), offset: 0 });
    // Its own band of the screen, with its 0 V line in it.
    const voltsPerDiv = fitting(high - low, height * 0.85);
    const middle = SCOPE_DIV_Y / 2 - height * (at + 0.5);
    const offset = Math.round((middle - (low + high) / 2 / voltsPerDiv) * 10) / 10;
    return channelChange(name, { voltsPerDiv, offset });
  });
  const watched = s.fft && measureTurns(traces[s.fft.source], 2, now);
  return {
    ...Object.assign({}, ...channels),
    timebase: lead.set.timebase,
    ...(watched && Number.isFinite(watched.frequency)
      ? { fft: { top: nearestStep(SCOPE_SPANS, 10 * watched.frequency) } }
      : {}),
    trigger: {
      level: undefined,
      source: lead.name,
      mode: trigger.mode === 'single' ? 'auto' : trigger.mode,
    },
  };
}

/** Time per division, written the way a scope shows it: 5 µs, 20 ms, 1 s. */
export function formatTime(seconds: number, space = ' '): string {
  // By what it rounds to, as a frequency is: a hair under 1 ms isn't 1000 µs.
  const a = Math.abs(seconds) / 0.9995;
  const [scale, unit] = a >= 1 ? [1, 's'] : a >= 1e-3 ? [1e3, 'ms'] : a >= 1e-6 ? [1e6, 'µs'] : [1e9, 'ns'];
  return `${+(seconds * scale).toPrecision(3)}${space}${unit}`;
}

export function formatVolts(volts: number, space = ' '): string {
  if (!Number.isFinite(volts)) return '—';
  // By what it rounds to, as a frequency is: a hair under 1 V isn't 1000 mV.
  const a = Math.abs(volts);
  return a >= 0.9995 || a === 0
    ? `${+volts.toFixed(a >= 10 ? 1 : 2)}${space}V`
    : `${+(volts * 1000).toFixed(0)}${space}mV`;
}

export function formatFrequency(hz: number, space = ' '): string {
  if (!Number.isFinite(hz) || hz <= 0) return '—';
  // By what it rounds to: a hair under 1 kHz isn't 1000 Hz.
  const [scale, unit] = hz >= 999950 ? [1e-6, 'MHz'] : hz >= 999.95 ? [1e-3, 'kHz'] : [1, 'Hz'];
  return `${+(hz * scale).toPrecision(4)}${space}${unit}`;
}
