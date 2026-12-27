// The bench oscilloscopes on the desk, laid out like small digital ones: a large screen on the left with soft keys
// under it for the menu along the screen's foot, and the controls on the right. The one with two channels follows a
// Siglent SDS1202X-E: the run keys, the time and trigger knobs, and for each channel its scale knob, its key and its
// position knob, joined by a line in its colour, over its input. The one with four follows the SDS1104X-E, where one
// pair of knobs turns whichever channel's key was pressed last. The knobs are endless encoders: the screen says what
// they're set to.
//
// The screen is drawn into a canvas (the 3D screen's texture), which the inspector also shows large.

import * as THREE from 'three';
import { canvasFont } from '../fonts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Id, ScopeDoc } from '../engine/circuit';
import {
  acCoupled,
  channelNumber,
  channelOf,
  channelsOf,
  chosenOf,
  DEFAULT_TRIGGER,
  findTrigger,
  flipped,
  formatFrequency,
  formatTime,
  formatVolts,
  isScopeKnob,
  knobChannel,
  measureScreen,
  sampleBefore,
  SCOPE4_TERMINALS,
  SCOPE_CHANNELS,
  SCOPE_DIV_X,
  SCOPE_DIV_Y,
  SCOPE_SIZE as S,
  SCOPE_SPANS,
  SCOPE_TERMINALS,
  SCOPE_TIMEBASES,
  SCOPE_VOLTS_PER_DIV,
  softKeys,
  terminalsOf,
  triggerOn,
  valueAt,
  valueUpTo,
  type ChannelSet,
  type Measurements,
  type Samples,
  type ScopeChannel,
  type ScopeControl,
  type ScopeFft,
  type ScopeKnob,
  type ScopeTerminalName,
} from '../engine/scope';
import { decibels, formatStrength, spectrum, strongest, type Spectrum } from '../engine/spectrum';
import { grounded, groundAll } from './grounding';
import {
  controlUnder,
  displayWindow,
  disposeWindow,
  instrumentCase,
  keyGeometry,
  keyLegend,
  KEYS,
  knobLine,
  knobMarkMaterial,
  knobMaterial,
  PANEL_INK,
  panelOf,
  panelText,
  printedPanel,
  ribbedKnob,
} from './instrument';
import { boxOf, lyingObstacle, pointOn, rayOn, setPose } from './pose';
import { boxObstacle, type Obstacle } from './routing';

const FRONT = S.z / 2;
const PANEL = panelOf(S);

// Front panel positions are x across from the centre and y up from the desk, mm.
const TOP = PANEL.y + PANEL.h / 2;

/** How far the big knobs stand out of the panel, and the small ones. */
const KNOB_DEPTH = 6.5;
const SMALL_DEPTH = 5;
/** How far a key stands out. */
const BUTTON_DEPTH = 1.8;

/** The keys under the screen, whose work is what the menu over them says: `softKeys` has it. */
const SOFT = ['soft1', 'soft2', 'soft3', 'soft4', 'soft5'] as const;
type SoftSpot = (typeof SOFT)[number];
/** A key of the panel: what it does, or for those under the screen which it is. */
type PanelKey = Exclude<ScopeControl, ScopeKnob> | SoftSpot;

type Print = (g: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, px: number) => void;
interface Round {
  x: number;
  y: number;
  r: number;
}
interface Key {
  x: number;
  y: number;
  w: number;
  h: number;
  /** What's printed on it, and how high, mm. */
  says?: readonly [string, number];
}
/** The front of a scope: where everything is on it. */
interface Face {
  knobs: Partial<Record<ScopeKnob, Round>>;
  keys: Partial<Record<PanelKey, Key>>;
  terminals: Partial<Record<ScopeTerminalName, { x: number; y: number }>>;
  print: Print;
}
const knobsOf = (face: Face): [ScopeKnob, Round][] => Object.entries(face.knobs) as [ScopeKnob, Round][];
const keysOf = (face: Face): [PanelKey, Key][] => Object.entries(face.keys) as [PanelKey, Key][];

/** The display, and the black glass round it. */
const DISPLAY = { x: -28, y: 61, w: 103, h: 64 };
const GLASS = { x: -28, y: 61, w: 111, h: 71 };

const softSpots = Object.fromEntries(
  SOFT.map((name, k) => [name, { x: DISPLAY.x + DISPLAY.w * ((k + 0.5) / SOFT.length - 0.5), y: 19.6, w: 13, h: 4.6 }]),
) as Record<SoftSpot, Key>;

/** Up from the desk: the run keys along the top. */
const RUN_ROW = TOP - 5.8;
const runKeys = (middle: number): Face['keys'] => ({
  run: { x: middle - 16, y: RUN_ROW, w: 13.5, h: 6.6, says: ['Run\nStop', 2] },
  single: { x: middle, y: RUN_ROW, w: 13.5, h: 6.6, says: ['Single', 2.1] },
  auto: { x: middle + 16, y: RUN_ROW, w: 13.5, h: 6.6, says: ['Auto\nSetup', 2] },
});

// Two channels: two columns of controls, each over its channel's input.
const LEFT = SCOPE_TERMINALS.CH1.x;
const RIGHT = SCOPE_TERMINALS.CH2.x;
const MIDDLE = (LEFT + RIGHT) / 2;
const ROW = { sweep: 75.4, volts: 55.8, channel: 46, position: 36.6 };
const TWO: Face = {
  knobs: {
    time: { x: LEFT, y: ROW.sweep, r: 5 },
    level: { x: RIGHT, y: ROW.sweep, r: 3.7 },
    volts1: { x: LEFT, y: ROW.volts, r: 5 },
    volts2: { x: RIGHT, y: ROW.volts, r: 5 },
    position1: { x: LEFT, y: ROW.position, r: 3.7 },
    position2: { x: RIGHT, y: ROW.position, r: 3.7 },
  },
  keys: {
    ...runKeys(MIDDLE),
    channel1: { x: LEFT, y: ROW.channel, w: 8, h: 4.8, says: ['1', 3.1] },
    channel2: { x: RIGHT, y: ROW.channel, w: 8, h: 4.8, says: ['2', 3.1] },
    fft: { x: MIDDLE, y: ROW.channel, w: 9, h: 4.8, says: ['FFT', 2.2] },
    ...softSpots,
  },
  terminals: SCOPE_TERMINALS,
  print: printTwo,
};

// Four: a column of channel keys beside the knobs they share, then the time, then the trigger.
const FOUR_AT = { keys: 36, vertical: 47.6, horizontal: 63.3, trigger: 78.3 };
const FOUR_ROW = { knob: 71.6, small: 42 };
const FOUR: Face = {
  knobs: {
    volts: { x: FOUR_AT.vertical, y: FOUR_ROW.knob, r: 5 },
    position: { x: FOUR_AT.vertical, y: FOUR_ROW.small, r: 3.7 },
    time: { x: FOUR_AT.horizontal, y: FOUR_ROW.knob, r: 5 },
    level: { x: FOUR_AT.trigger, y: FOUR_ROW.small, r: 3.7 },
  },
  keys: {
    ...runKeys(MIDDLE),
    ...Object.fromEntries(
      SCOPE_CHANNELS.map((name, k): [string, Key] => [
        `channel${k + 1}`,
        { x: FOUR_AT.keys, y: 76.5 - 11.5 * k, w: 8.4, h: 5, says: [name[2], 3.1] },
      ]),
    ),
    fft: { x: FOUR_AT.horizontal, y: FOUR_ROW.small, w: 10.4, h: 5.4, says: ['FFT', 2.4] },
    modeAuto: { x: FOUR_AT.trigger, y: 75.4, w: 11.4, h: 5, says: ['Auto', 2.1] },
    modeNormal: { x: FOUR_AT.trigger, y: 67, w: 11.4, h: 5, says: ['Normal', 2.1] },
    ...softSpots,
  },
  terminals: SCOPE4_TERMINALS,
  print: printFour,
};
const faceOf = (doc: Pick<ScopeDoc, 'channels'>): Face => (doc.channels === 4 ? FOUR : TWO);
const isBig = (knob: Round): boolean => knob.r > 4.5;
const depthOf = (knob: Round): number => (isBig(knob) ? KNOB_DEPTH : SMALL_DEPTH);

/* --------------------------------------------------------------------------- screen --- */

const SCREEN_PX = 9;
const IMAGE_W = Math.round(DISPLAY.w * SCREEN_PX);
const IMAGE_H = Math.round(DISPLAY.h * SCREEN_PX);
/** Status along the top, the soft keys' menu along the bottom, the channels down the right; the graticule between. */
const TOP_BAR = 38;
const MENU = 66;
const SIDE_W = 176;
const EDGE = 26;
interface Grid {
  x: number;
  y: number;
  w: number;
  h: number;
}
const gridIn = (left: number, foot: number): Grid => {
  const w = Math.floor((IMAGE_W - SIDE_W - left - 8) / SCOPE_DIV_X) * SCOPE_DIV_X;
  const h = Math.floor((IMAGE_H - TOP_BAR - MENU - 14 - foot) / SCOPE_DIV_Y) * SCOPE_DIV_Y;
  return { x: left, y: TOP_BAR + 4, w, h };
};
const GRID = gridIn(EDGE, 0);
/** The one for frequencies, with room round it for what its lines stand for. */
const FFT_GRID = gridIn(44, 18);

/**
 * Each trace is the colour of its input. They're Siglent's, off the maker's photos of the scopes these follow: a lemon
 * yellow, a magenta, a blue and a green on the screen, and the same yellow and paler others printed on the panel. The
 * blue is further from the menu's own than theirs, to be told from it.
 */
const TRACE: Record<ScopeChannel, string> = { CH1: '#f4ef3a', CH2: '#f468e4', CH3: '#6a9dff', CH4: '#43dd8c' };
export const CHANNEL_PRINT: Record<ScopeChannel, string> = {
  CH1: '#e7dd21',
  CH2: '#f397c5',
  CH3: '#6dbfea',
  CH4: '#86d69b',
};
const INK = '#eef0f1';
const DIM = '#8d949a';
const BAR = '#3b3e42';
const CYAN = '#1fb6ea';

export interface ScopeShown {
  on: boolean;
  paused: boolean;
  time: number;
  traces: Partial<Record<ScopeChannel, Samples>>;
  /** Which inputs have a wire to something in the circuit. */
  wired?: Partial<Record<ScopeTerminalName, boolean>>;
}

export interface ScopeHit {
  id: Id;
  /** The knob or button under the ray, if any. */
  control: ScopeControl | null;
  /** On a knob: which half of it, as seen from the front (-1 left, 1 right). */
  side?: -1 | 1;
  distance: number;
  point: THREE.Vector3;
}

/** What the screen shows for one channel: how it's set, its recording on screen and what's measured of it. */
interface Channel extends ChannelSet {
  name: ScopeChannel;
  trace?: Samples;
  wired: boolean;
  /** Measured the way up it's shown; `shown` is after its coupling too. */
  m: Measurements | null;
  shown: Measurements | null;
}

/** Where the picture ends and whether a trigger put it there, and the trigger's level as the screen has it. */
interface Picture {
  end: number;
  triggered: boolean;
  level: number;
  /** When it was drawn: how far everything had been recorded. */
  time: number;
  /**
   * Where the stretch ends whose frequencies it shows. They need no trigger, and the last of a fast wave is all that's
   * read closely, so that's now; but where one trigger is being waited for, what came with it is what's asked about.
   */
  heard: number;
}

/** Run state: running, stopped (holding the last picture), or waiting for one trigger. */
export type ScopeRun = 'run' | 'stop' | 'single';

/** Pixel height of 1 V on a channel, and where its 0 V line is. */
function vertical(ch: Channel): { zero: number; perVolt: number } {
  const perDiv = GRID.h / SCOPE_DIV_Y;
  return { zero: GRID.y + GRID.h / 2 - ch.offset * perDiv, perVolt: perDiv / ch.voltsPerDiv };
}

/**
 * Draws a recording as straight lines between its samples, a soft glow under a crisp line. Where many samples fall in
 * one column of pixels it draws their whole spread there, so a fast signal on a slow time base shows as the
 * band it fills instead of a few samples picked out of it.
 */
function wave(g: CanvasRenderingContext2D, ch: Channel, end: number, span: number, shift: number): void {
  const trace = ch.trace;
  if (!trace?.t.length) return;
  const { t, v } = trace;
  const start = end - span;
  const { zero, perVolt } = vertical(ch);
  const up = ch.flipped ? -perVolt : perVolt;
  const yOf = (volts: number): number => zero + shift * perVolt - volts * up;
  g.save();
  g.beginPath();
  g.rect(GRID.x, GRID.y, GRID.w, GRID.h);
  g.clip();
  g.beginPath();
  let drawing = false;
  let column = NaN;
  let lo = 0;
  let hi = 0;
  let last = 0;
  const flush = (): void => {
    if (!drawing || lo === hi) return;
    g.lineTo(column, yOf(lo));
    g.lineTo(column, yOf(hi));
    g.lineTo(column, yOf(last));
  };
  // There can be a hundred thousand of them in each of four channels, so they're gone through once and drawn twice.
  const first = Math.max(0, sampleBefore(trace, start) + 1);
  const perSecond = GRID.w / span;
  for (let i = first - 1, over = false; !over; i++) {
    over = i >= first && !(t[i] < end);
    const volts = over ? valueUpTo(trace, end) : i < first ? valueAt(trace, start) : v[i];
    if (!Number.isFinite(volts)) {
      flush();
      drawing = false;
      continue;
    }
    const x = GRID.x + ((over ? end : i < first ? start : t[i]) - start) * perSecond;
    const c = Math.round(x);
    if (drawing && c === column) {
      if (volts < lo) lo = volts;
      if (volts > hi) hi = volts;
      last = volts;
      continue;
    }
    flush();
    if (drawing) g.lineTo(x, yOf(volts));
    else g.moveTo(x, yOf(volts));
    drawing = true;
    column = c;
    lo = hi = last = volts;
  }
  flush();
  g.strokeStyle = TRACE[ch.name];
  g.lineJoin = 'round';
  g.lineCap = 'round';
  for (const [width, alpha] of [
    [9, 0.16],
    [2.8, 1],
  ]) {
    g.lineWidth = width;
    g.globalAlpha = alpha;
    g.stroke();
  }
  g.restore();
}

/** The graticule: dotted lines, five dots a division, a tick at each along the centre axes, and a frame. */
function graticule(g: CanvasRenderingContext2D): void {
  const { x, y, w, h } = GRID;
  g.fillStyle = '#4b5054';
  for (let i = 1; i < SCOPE_DIV_X; i++)
    for (let k = 0; k <= SCOPE_DIV_Y * 5; k++)
      g.fillRect(x + (i * w) / SCOPE_DIV_X - 0.75, y + (k * h) / 40 - 0.75, 1.5, 1.5);
  for (let i = 1; i < SCOPE_DIV_Y; i++)
    for (let k = 0; k <= SCOPE_DIV_X * 5; k++)
      g.fillRect(x + (k * w) / 50 - 0.75, y + (i * h) / SCOPE_DIV_Y - 0.75, 1.5, 1.5);
  g.fillStyle = '#6a7075';
  for (let i = 0; i <= SCOPE_DIV_X * 5; i++) g.fillRect(x + (i * w) / 50 - 0.75, y + h / 2 - 4, 1.5, 8);
  for (let i = 0; i <= SCOPE_DIV_Y * 5; i++) g.fillRect(x + w / 2 - 4, y + (i * h) / 40 - 0.75, 8, 1.5);
  g.strokeStyle = '#6a7075';
  g.lineWidth = 1.5;
  g.strokeRect(x, y, w, h);
}

/** What a spectrum's axes stand for: where a frequency and a strength are on its graticule. */
interface Axes {
  xOf(hz: number): number;
  yOf(rms: number): number;
}
/** The strongest that fits on the screen in dBV, and how many of them a division is. */
const TOP_DB = 20;
const DB_PER_DIV = 10;
/** Tens a log axis covers: 5 Hz to 5 kHz. A linear one starts from nothing. */
const DECADES = 3;
const lowest = (fft: ScopeFft): number => (fft.log ? fft.top / 10 ** DECADES : 0);

function axesOf(fft: ScopeFft, voltsPerDiv: number): Axes {
  const { x, y, w, h } = FFT_GRID;
  const perDiv = h / SCOPE_DIV_Y;
  return {
    xOf: (hz) => x + w * (fft.log ? 1 + Math.log10(hz / fft.top) / DECADES : hz / fft.top),
    yOf: (rms) => y + (fft.volts ? h - (rms / voltsPerDiv) * perDiv : ((TOP_DB - decibels(rms)) / DB_PER_DIV) * perDiv),
  };
}

/** The graticule for frequencies, and what its lines stand for down the left and along the foot. */
function frequencyGrid(g: CanvasRenderingContext2D, fft: ScopeFft, { xOf }: Axes, voltsPerDiv: number): void {
  const { x, y, w, h } = FFT_GRID;
  const perDiv = h / SCOPE_DIV_Y;
  const across = (at: number, dots: number, color: string): void => {
    g.fillStyle = color;
    for (let k = 0; k <= dots; k++) g.fillRect(at - 0.75, y + (k * h) / dots - 0.75, 1.5, 1.5);
  };
  const says = (text: string, at: number, up: number, align: CanvasTextAlign): void => {
    g.font = canvasFont('label', 600, 19);
    g.fillStyle = DIM;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillText(text, at, up);
  };
  const foot = y + h + 13;
  /** A frequency at its line, unless that has it run off the end. */
  const mark = (hz: number): void => {
    const at = xOf(hz);
    const text = formatFrequency(hz);
    g.font = canvasFont('label', 600, 19);
    const wide = g.measureText(text).width;
    if (at > x + w - 1) says(text, x + w, foot, 'right');
    else if (at + wide / 2 < x + w - 90 && at - wide / 2 > x + 40) says(text, at, foot, 'center');
  };
  if (fft.log) {
    for (let ten = 10 ** Math.floor(Math.log10(fft.top) - DECADES); ten < fft.top; ten *= 10)
      for (let k = 1; k < 10; k++) {
        const at = xOf(ten * k);
        if (at < x + 1 || at > x + w - 1) continue;
        if (k === 1) mark(ten);
        across(at, k === 1 ? 80 : 16, k === 1 ? '#6a7075' : '#4b5054');
      }
  } else
    for (let i = 1; i < SCOPE_DIV_X; i++) {
      across(x + (i * w) / SCOPE_DIV_X, SCOPE_DIV_Y * 5, '#4b5054');
      if (i % 2 === 0) mark((fft.top * i) / SCOPE_DIV_X);
    }
  says(fft.log ? formatFrequency(lowest(fft)) : '0', x, foot, 'center');
  mark(fft.top);
  const milli = voltsPerDiv * SCOPE_DIV_Y < 1;
  for (let i = 0; i <= SCOPE_DIV_Y; i++) {
    const up = y + i * perDiv;
    g.fillStyle = '#4b5054';
    if (i && i < SCOPE_DIV_Y)
      for (let k = 0; k <= SCOPE_DIV_X * 5; k++) g.fillRect(x + (k * w) / 50 - 0.75, up - 0.75, 1.5, 1.5);
    if (i % 2) continue;
    const volts = (SCOPE_DIV_Y - i) * voltsPerDiv * (milli ? 1000 : 1);
    const value = fft.volts ? +volts.toPrecision(3) : TOP_DB - i * DB_PER_DIV;
    says(String(value).replace('-', '−'), x - 6, Math.max(y + 9, Math.min(up, y + h - 6)), 'right');
  }
  says(fft.volts ? (milli ? 'mV' : 'V') : 'dBV', x + 8, y + 14, 'left');
  g.strokeStyle = '#6a7075';
  g.lineWidth = 1.5;
  g.strokeRect(x, y, w, h);
}

/** The frequencies in a signal as a line, filled in under it, with a mark over the strongest. */
function frequencies(
  g: CanvasRenderingContext2D,
  { rms, hz }: Spectrum,
  peak: Peak | null,
  { xOf, yOf }: Axes,
  color: string,
  steady: boolean,
): void {
  const { x, y, w, h } = FFT_GRID;
  const floor = y + h;
  // Well off the screen is far enough: nothing at all is at no height in dBV.
  const up = (k: number): number => Math.max(y - 20, Math.min(floor + 20, k || steady ? yOf(rms[k]) : floor + 20));
  // What's steady is at nothing hertz, which a log axis never gets to.
  const first = xOf(0) < x ? 1 : 0;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.beginPath();
  g.moveTo(xOf(first * hz), up(first));
  for (let k = first + 1; k < rms.length; k++) g.lineTo(xOf(k * hz), up(k));
  g.strokeStyle = g.fillStyle = color;
  g.lineWidth = 2.4;
  g.lineJoin = 'round';
  g.stroke();
  g.lineTo(x + w + 20, floor + 20);
  g.lineTo(x - 20, floor + 20);
  g.globalAlpha = 0.16;
  g.fill();
  g.restore();
  if (!peak || xOf(peak.hz) > x + w) return;
  const at = xOf(peak.hz);
  const tip = Math.max(y + 16, Math.min(floor - 4, yOf(peak.rms) - 6));
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(at - 8, tip - 13);
  g.lineTo(at + 8, tip - 13);
  g.lineTo(at, tip);
  g.closePath();
  g.fill();
  const text = formatFrequency(peak.hz);
  g.font = canvasFont('label', 600, 23);
  g.textBaseline = 'middle';
  const right = at + 16 + g.measureText(text).width < x + w;
  g.textAlign = right ? 'left' : 'right';
  g.fillText(text, at + (right ? 14 : -14), tip - 7);
}

/** A small flag on the graticule's edge: a channel's 0 V line on the left, the trigger level on the right. */
function flag(g: CanvasRenderingContext2D, side: 'left' | 'right', y: number, color: string, text: string): void {
  const at = Math.max(GRID.y + 9, Math.min(GRID.y + GRID.h - 9, y));
  g.fillStyle = color;
  g.beginPath();
  if (side === 'left') {
    const x = GRID.x;
    g.moveTo(x - 24, at - 10);
    g.lineTo(x - 9, at - 10);
    g.lineTo(x, at);
    g.lineTo(x - 9, at + 10);
    g.lineTo(x - 24, at + 10);
  } else {
    const x = GRID.x + GRID.w;
    g.moveTo(x + 1, at);
    g.lineTo(x + 13, at - 10);
    g.lineTo(x + 13, at + 10);
  }
  g.closePath();
  g.fill();
  if (!text) return;
  g.fillStyle = '#000000';
  g.font = canvasFont('label', 700, 19);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, GRID.x - 15, at + 1);
}

/** Which way the trigger's edge goes: a step up or down, 20 px across, its middle at `x`, `y`. */
function edgeSign(g: CanvasRenderingContext2D, x: number, y: number, rise: boolean, color: string): void {
  const k = rise ? 1 : -1;
  g.strokeStyle = g.fillStyle = color;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x - 10, y + 8 * k);
  g.lineTo(x, y + 8 * k);
  g.lineTo(x, y - 8 * k);
  g.lineTo(x + 10, y - 8 * k);
  g.stroke();
  g.beginPath();
  g.moveTo(x - 5, y + 3 * k);
  g.lineTo(x + 5, y + 3 * k);
  g.lineTo(x, y - 5 * k);
  g.closePath();
  g.fill();
}

/** An arrow pointing down, for a channel that's shown upside down: `x`, `y` is its middle. */
function downArrow(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  g.strokeStyle = g.fillStyle = color;
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(x, y - 9);
  g.lineTo(x, y + 2);
  g.stroke();
  g.beginPath();
  g.moveTo(x - 6, y);
  g.lineTo(x + 6, y);
  g.lineTo(x, y + 9);
  g.closePath();
  g.fill();
}

/** The strongest frequency in a signal, and how strong it is, volts RMS. */
type Peak = NonNullable<ReturnType<typeof strongest>>;

/** Everything the screen shows, drawn into `g` (IMAGE_W × IMAGE_H). */
function drawScreen(
  g: CanvasRenderingContext2D,
  s: ScopeShown,
  doc: ScopeDoc,
  run: ScopeRun,
  view: Picture,
  channels: Channel[],
  found: { spectrum: Spectrum | null; peak: Peak | null },
): void {
  g.fillStyle = '#000000';
  g.fillRect(0, 0, IMAGE_W, IMAGE_H);
  const { timebase: span, trigger = DEFAULT_TRIGGER, fft } = doc;
  const channel = (name: ScopeChannel): Channel => channels.find((c) => c.name === name)!;
  const source = channel(trigger.source);
  const four = channels.length > 2;
  const chosen = four ? chosenOf(doc) : null;

  if (fft) {
    const from = channel(fft.source);
    const axes = axesOf(fft, from.voltsPerDiv);
    frequencyGrid(g, fft, axes, from.voltsPerDiv);
    if (s.on && found.spectrum) frequencies(g, found.spectrum, found.peak, axes, TRACE[fft.source], !from.ac);
  } else {
    graticule(g);
    // The one the knobs turn over the others.
    const over = [...channels].sort((a, b) => Number(a.name === chosen) - Number(b.name === chosen));
    for (const ch of s.on ? over : []) {
      if (!ch.on || !ch.trace) continue;
      wave(g, ch, view.end, span, ch.ac && ch.m ? ch.m.mean : 0);
    }
    for (const ch of over)
      if (ch.on && (ch.wired || !four)) flag(g, 'left', vertical(ch).zero, TRACE[ch.name], ch.name[2]);
    if (source.on)
      flag(
        g,
        'right',
        vertical(source).zero - (view.level - (source.ac && source.m ? source.m.mean : 0)) * vertical(source).perVolt,
        TRACE[source.name],
        '',
      );
  }
  // Along the top: whose it is, the run state, the time base, and how fast the trigger's signal is.
  const text = (s: string, x: number, y: number, color: string, size = 23, align: CanvasTextAlign = 'left'): void => {
    g.font = canvasFont('label', 600, size);
    g.fillStyle = color;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillText(s, x, y);
  };
  g.fillStyle = BAR;
  g.fillRect(0, 0, IMAGE_W, TOP_BAR);
  const midY = TOP_BAR / 2 + 1;
  g.font = canvasFont('label', 800, 25);
  g.fillStyle = '#ffffff';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('BREDBORD', 12, midY);
  let x = 12 + g.measureText('BREDBORD').width + 16;
  const state = !s.on
    ? 'Off'
    : run === 'stop'
      ? 'Stop'
      : run === 'single'
        ? 'Wait'
        : s.paused
          ? 'Hold'
          : view.triggered
            ? 'Trig’d'
            : trigger.mode === 'normal'
              ? 'Wait'
              : 'Auto';
  const stateColor =
    !s.on || state === 'Stop'
      ? '#f0473b'
      : state === 'Wait' || state === 'Hold'
        ? '#ffb52e'
        : state === 'Auto'
          ? '#7dea5a'
          : CYAN;
  g.font = canvasFont('label', 600, 23);
  const sw = g.measureText(state).width + 18;
  g.fillStyle = stateColor;
  g.fillRect(x, 5, sw, TOP_BAR - 10);
  text(state, x + sw / 2, midY, '#06202b', 23, 'center');
  x += sw + 16;
  const range = fft && `${fft.log ? formatFrequency(lowest(fft)) : 0} to ${formatFrequency(fft.top)}`;
  text(range ?? `M ${formatTime(span / SCOPE_DIV_X)}/`, x, midY, INK);
  if (source.on && source.m && Number.isFinite(source.m.frequency))
    text(`f = ${formatFrequency(source.m.frequency)}`, IMAGE_W - 12, midY, TRACE[source.name], 23, 'right');
  // The trigger point, at the middle of the screen.
  if (!fft) {
    g.fillStyle = CYAN;
    g.beginPath();
    g.moveTo(GRID.x + GRID.w / 2 - 10, TOP_BAR);
    g.lineTo(GRID.x + GRID.w / 2 + 10, TOP_BAR);
    g.lineTo(GRID.x + GRID.w / 2, TOP_BAR + 13);
    g.closePath();
    g.fill();
  }

  // Down the right: the trigger or the strongest frequency, then each channel's scale and what's measured of it.
  const left = IMAGE_W - SIDE_W + 8;
  const right = IMAGE_W - 10;
  const box = (y: number, h: number): void => {
    g.fillStyle = '#26292c';
    g.fillRect(left - 6, y, SIDE_W - 2, h);
  };
  const chip = (label: string, y: number, color: string, on = true): void => {
    g.font = canvasFont('label', 700, 21);
    const w = Math.max(34, g.measureText(label).width + 14);
    g.beginPath();
    g.roundRect(right - w, y - 13, w, 26, 6);
    if (on) {
      g.fillStyle = color;
      g.fill();
    } else {
      g.strokeStyle = DIM;
      g.lineWidth = 1.5;
      g.stroke();
    }
    text(label, right - w / 2, y + 1, on ? '#000000' : DIM, 21, 'center');
  };
  let y = TOP_BAR + 4;
  const tint = TRACE[(fft ?? trigger).source];
  box(y, 100);
  text(fft ? 'Strongest' : 'Trigger', left, y + 20, tint);
  chip((fft ?? trigger).source, y + 20, tint);
  if (fft) {
    const { peak } = found;
    text(s.on && peak ? formatFrequency(peak.hz) : '—', right, y + 50, INK, 23, 'right');
    text(s.on && peak ? formatStrength(peak.rms, !!fft.volts) : '—', right, y + 80, INK, 23, 'right');
  } else {
    edgeSign(g, left + 12, y + 50, trigger.edge === 'rise', tint);
    text(trigger.mode === 'normal' ? 'Normal' : 'Auto', right, y + 50, tint, 22, 'right');
    text('L', left, y + 80, tint);
    text(formatVolts(view.level), right, y + 80, tint, 23, 'right');
  }
  y += 108;
  // Two have room for a line more, and for some air.
  const [h, gap, scale, rows] = four ? [83, 6, 45, [69]] : [154, 8, 50, [92, 124]];
  for (const ch of channels) {
    const color = ch.on ? TRACE[ch.name] : DIM;
    box(y, h);
    if (ch.name === chosen && ch.on) {
      g.fillStyle = color;
      g.fillRect(left - 6, y, 3, h);
    }
    text(ch.name, left, y + 20, color);
    if (ch.on && ch.flipped) downArrow(g, left + 52, y + 19, color);
    chip(ch.on ? (ch.ac ? 'AC' : 'DC') : 'Off', y + 20, color, ch.on);
    if (ch.on) {
      text(`${formatVolts(ch.voltsPerDiv)}/`, right, y + scale, INK, 23, 'right');
      const measured: [string, string][] = !ch.wired
        ? [['Not connected', '']]
        : !s.on || !ch.shown
          ? []
          : [
              ['Vpp', formatVolts(ch.shown.pp)],
              Number.isFinite(ch.shown.frequency)
                ? ['Freq', formatFrequency(ch.shown.frequency)]
                : ['Mean', formatVolts(ch.shown.mean)],
            ];
      rows.forEach((down, i) => {
        const [name, value] = measured[i] ?? ['', ''];
        text(name, left, y + down, DIM, 21);
        text(value, right, y + down, INK, 23, 'right');
      });
    }
    y += h + gap;
  }

  // Along the bottom, what each soft key under the screen changes and what it's set to.
  const menu = softKeys(doc);
  const cell = IMAGE_W / menu.length;
  menu.forEach(({ name, value }, i) => {
    g.fillStyle = BAR;
    g.beginPath();
    g.roundRect(i * cell + 3, IMAGE_H - MENU + 2, cell - 6, MENU - 4, 5);
    g.fill();
    text(name, (i + 0.5) * cell, IMAGE_H - MENU + 21, INK, 21, 'center');
    text(value, (i + 0.5) * cell, IMAGE_H - MENU + 47, CYAN, 23, 'center');
  });

  // What's missing, in the middle of the screen.
  const wired = (name: ScopeTerminalName): boolean => !s.wired || !!s.wired[name];
  const names = channels.map((ch) => ch.name);
  const fast = fft && channel(fft.source).m?.frequency;
  const note = !s.on
    ? 'Turn the power on to see signals'
    : !wired('GND')
      ? 'Connect GND to the circuit’s ground'
      : fft && !wired(fft.source)
        ? `Wire ${fft.source} to a signal`
        : !names.some(wired)
          ? `Wire ${four ? 'a channel' : names.join(' or ')} to a signal`
          : fft && fast && fast > fft.top
            ? `${fft.source} is faster than ${formatFrequency(fft.top)}: turn the time knob left`
            : '';
  if (note) {
    g.font = canvasFont('label', 600, 30);
    const w = g.measureText(note).width + 40;
    g.fillStyle = 'rgba(12,14,13,0.85)';
    g.beginPath();
    g.roundRect(GRID.x + (GRID.w - w) / 2, GRID.y + GRID.h / 2 - 30, w, 60, 8);
    g.fill();
    g.fillStyle = s.on ? '#ffb52e' : INK;
    g.textAlign = 'center';
    g.fillText(note, GRID.x + GRID.w / 2, GRID.y + GRID.h / 2 + 1);
  }
}

/* ----------------------------------------------------------------------------- parts --- */

const bncMetal = new THREE.MeshStandardMaterial({ color: 0xd6d9de, metalness: 0.92, roughness: 0.24 });
const bncPin = new THREE.MeshStandardMaterial({ color: 0xd6c48a, metalness: 1, roughness: 0.3 });
const bncInsulator = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.55 });
const jackMaterial = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.45 });
const portMaterial = new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 0.7 });
/** A channel's key is lit in its colour while it's shown: brightly, if there's a pair of knobs for all and they turn it. */
const channelKey = (glow: number): Record<ScopeChannel, THREE.MeshStandardMaterial> => {
  const lit = (color: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.45, emissive: color, emissiveIntensity: glow });
  return { CH1: lit(0xf6e833), CH2: lit(0xf58cc4), CH3: lit(0x62b9f2), CH4: lit(0x74dc93) };
};
const channelLit = channelKey(0.4);
const channelOn = channelKey(0.02);
for (const m of [KEYS, channelLit, channelOn].flatMap((all) => Object.values(all))) grounded(m, 'foot');

let shared: {
  body: THREE.Group;
  bigKnob: THREE.BufferGeometry;
  smallKnob: THREE.BufferGeometry;
  bigMark: THREE.BufferGeometry;
  smallMark: THREE.BufferGeometry;
  keys: Map<string, THREE.BufferGeometry>;
  bnc: THREE.BufferGeometry;
  bncInsulator: THREE.BufferGeometry;
  bncPin: THREE.BufferGeometry;
  jack: THREE.BufferGeometry;
  jackRing: THREE.BufferGeometry;
  port: THREE.BufferGeometry;
  portShell: THREE.BufferGeometry;
} | null = null;

/** What a panel's print is drawn with: where things go in mm, and lettering. */
function printer(...[g, X, Y, px]: Parameters<Print>) {
  const area = (x0: number, x1: number, y0: number, y1: number): void => {
    g.fillStyle = PANEL_INK.area;
    g.beginPath();
    g.roundRect(X(x0), Y(y1), (x1 - x0) * px, (y1 - y0) * px, 1.6 * px);
    g.fill();
  };
  const label = (text: string, x: number, y: number, mm = 1.9, color: string = PANEL_INK.text): void =>
    panelText(g, text, X(x), Y(y), mm, color);
  /** A ring round a key, in its channel's colour. */
  const ring = (name: ScopeChannel, { x, y, w, h }: Key): void => {
    g.fillStyle = CHANNEL_PRINT[name];
    g.beginPath();
    g.ellipse(X(x), Y(y), (w / 2 + 1) * px, (h / 2 + 0.9) * px, 0, 0, 2 * Math.PI);
    g.fill();
  };
  /** A socket's name, under a strip of its channel's colour. */
  const socket = (name: ScopeTerminalName, x: number, half: number): void => {
    if (name !== 'GND') {
      g.fillStyle = CHANNEL_PRINT[name];
      g.fillRect(X(x - half), Y(28.4), 2 * half * px, 0.9 * px);
    }
    label(name, x, 25.6, 2.2);
  };
  /** Whose it is, and what, under the screen. */
  const name = (what: string): void => {
    g.textAlign = 'left';
    label('BREDBORD', -66, 11.4, 3.4);
    label(what, -48.4, 11.3, 1.9, PANEL_INK.soft);
    g.textAlign = 'center';
  };
  return { area, label, ring, socket, name };
}

/** The front panel's printing: the shaded groups of controls, each channel's line, and names. */
function printTwo(...to: Parameters<Print>): void {
  const [g, X, Y, px] = to;
  const { area, label, ring, socket, name: called } = printer(...to);
  const edge = 14.5;
  area(LEFT - edge, MIDDLE - 0.5, 67.6, 87.2);
  area(MIDDLE + 0.5, RIGHT + edge, 67.6, 87.2);
  area(LEFT - edge, RIGHT + edge, 29.6, 66.6);
  label('Horizontal', LEFT, 84.8, 2.2);
  label('Trigger', RIGHT, 84.8, 2.2);
  label('Vertical', MIDDLE, 64.2, 2.2);
  // Which way each knob goes: coarse on the left, fine on the right.
  const scale = (x: number, y: number, a: string, b: string): void => {
    label(a, x - 8.6, y, 1.7);
    label(b, x + 8.6, y, 1.7);
  };
  scale(LEFT, 80.4, 's', 'µs');
  scale(LEFT, 61, 'V', 'mV');
  scale(RIGHT, 61, 'V', 'mV');
  label('Level', RIGHT - 9, ROW.sweep, 1.7);
  label('Push 50%', RIGHT, 69.4, 1.5);
  label('Scale', MIDDLE, ROW.volts, 1.7);
  label('Position', MIDDLE, ROW.position, 1.7);
  label('Push zero', LEFT, 31, 1.5);
  label('Push zero', RIGHT, 31, 1.5);
  // A channel's knobs, key and input, joined up in its colour.
  for (const [name, x] of [
    ['CH1', LEFT],
    ['CH2', RIGHT],
  ] as const) {
    g.fillStyle = g.strokeStyle = CHANNEL_PRINT[name];
    g.lineWidth = 1.3 * px;
    g.beginPath();
    g.moveTo(X(x), Y(ROW.volts));
    g.lineTo(X(x), Y(ROW.position));
    g.stroke();
    for (const [y, r] of [
      [ROW.volts, 6.4],
      [ROW.position, 4.9],
    ]) {
      g.beginPath();
      g.arc(X(x), Y(y), r * px, 0, 2 * Math.PI);
      g.fill();
    }
    ring(name, TWO.keys[`channel${channelNumber(name)}`]!);
    socket(name, x, 5);
  }
  socket('GND', MIDDLE, 0);
  called('Two-channel digital oscilloscope');
}

/** And with four: the keys that pick a channel beside the knobs they pick for, then the time, then the trigger. */
function printFour(...to: Parameters<Print>): void {
  const { area, label, ring, socket, name: called } = printer(...to);
  const { vertical, horizontal, trigger } = FOUR_AT;
  const { knob, small } = FOUR_ROW;
  const [low, high] = [29.6, 87.2];
  area(29.6, 55.4, low, high);
  area(56.2, 70.4, low, high);
  area(71.2, 85.4, low, high);
  label('Vertical', 42.5, 84.2, 2.2);
  label('Horizontal', horizontal, 84.2, 2.2);
  label('Trigger', trigger, 84.2, 2.2);
  // Which way each knob goes: coarse on the left, fine on the right.
  for (const [x, a, b] of [
    [vertical, 'V', 'mV'],
    [horizontal, 's', 'µs'],
  ] as const) {
    label(a, x - 5.4, knob + 6.6, 1.7);
    label(b, x + 5.4, knob + 6.6, 1.7);
  }
  label('Scale', vertical, knob - 7.6, 1.8);
  label('Time', horizontal, knob - 7.6, 1.8);
  label('Position', vertical, small + 6.4, 1.8);
  label('Push zero', vertical, small - 6.2, 1.5);
  label('Level', trigger, small + 6.4, 1.8);
  label('Push 50%', trigger, small - 6.2, 1.5);
  label('Frequencies', horizontal, small - 6.2, 1.5);
  for (const name of SCOPE_CHANNELS) ring(name, FOUR.keys[`channel${channelNumber(name)}`]!);
  for (const [name, { x }] of Object.entries(FOUR.terminals)) socket(name as ScopeTerminalName, x, 4.4);
  called('Four-channel digital oscilloscope');
}

/** A BNC socket's metal, at about two thirds the size of a real one: hex nut, hollow barrel and bayonet studs. */
function bncBody(): THREE.BufferGeometry {
  const nut = new THREE.CylinderGeometry(5.6, 5.6, 1.5, 6).rotateX(Math.PI / 2).translate(0, 0, 0.75);
  const profile = [
    [0, 1.4],
    [4.5, 1.4],
    [4.5, 5.4],
    [4.1, 5.8],
    [3.3, 5.8],
    [3.3, 2.6],
    [0, 2.6],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  const barrel = new THREE.LatheGeometry(profile, 28).rotateX(Math.PI / 2);
  const studs = new THREE.CylinderGeometry(0.6, 0.6, 11.4, 8).rotateZ(Math.PI / 2).translate(0, 0, 4.2);
  return mergeGeometries([nut, barrel, studs])!.scale(BNC_SCALE, BNC_SCALE, BNC_SCALE);
}
const BNC_SCALE = 0.8;

/** Each kind's panel, and what's printed on its keys: made when the first of that kind is. */
const fronts = new Map<Face, { panel: THREE.Mesh; legends: Map<PanelKey, THREE.Mesh> }>();
function frontOf(face: Face): { panel: THREE.Mesh; legends: Map<PanelKey, THREE.Mesh> } {
  let front = fronts.get(face);
  if (front) return front;
  const legends = new Map<PanelKey, THREE.Mesh>();
  for (const [name, { w, h, says }] of keysOf(face)) {
    if (!says) continue;
    const [text, mm] = says;
    legends.set(name, keyLegend(text, w, h, BUTTON_DEPTH, mm, name === 'auto' ? '#ffffff' : PANEL_INK.text));
  }
  fronts.set(face, (front = { panel: printedPanel(S, face.print), legends }));
  return front;
}

function geometries(): NonNullable<typeof shared> {
  if (shared) return shared;
  const along = (g: THREE.BufferGeometry, z: number): THREE.BufferGeometry => g.rotateX(Math.PI / 2).translate(0, 0, z);
  const ring = [
    [1.3, 1],
    [2, 1],
    [2, 4],
    [1.3, 4],
    [1.3, 1],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  shared = {
    body: instrumentCase(S, true),
    bigKnob: ribbedKnob(5, KNOB_DEPTH),
    smallKnob: ribbedKnob(3.7, SMALL_DEPTH),
    bigMark: knobLine(5, KNOB_DEPTH),
    smallMark: knobLine(3.7, SMALL_DEPTH),
    keys: new Map(),
    bnc: bncBody(),
    bncInsulator: along(new THREE.CylinderGeometry(2.7 * BNC_SCALE, 2.7 * BNC_SCALE, 1, 24), 3.1 * BNC_SCALE),
    bncPin: along(new THREE.CylinderGeometry(0.75 * BNC_SCALE, 0.75 * BNC_SCALE, 2.2 * BNC_SCALE, 12), 4.6 * BNC_SCALE),
    // Ground is a plain 4 mm socket.
    jack: mergeGeometries([
      along(new THREE.CylinderGeometry(4.2, 4.5, 1.2, 32), 0.6),
      along(new THREE.CylinderGeometry(3, 3.2, 3.6, 32), 1.8),
    ])!,
    jackRing: new THREE.LatheGeometry(ring, 28).rotateX(Math.PI / 2),
    port: new THREE.BoxGeometry(11.4, 4, 0.5).translate(0, 0, 0.35),
    portShell: mergeGeometries([
      ...[-1, 1].map((k) => new THREE.BoxGeometry(12.6, 0.5, 1).translate(0, k * 2.3, 0.5)),
      ...[-1, 1].map((k) => new THREE.BoxGeometry(0.5, 5.1, 1).translate(k * 6.1, 0, 0.5)),
      new THREE.BoxGeometry(9.6, 1.3, 0.7).translate(0, 0.7, 0.45),
    ])!,
  };
  return shared;
}

/* ----------------------------------------------------------------------------- model --- */

/** One scope on the desk, with its live display. */
class ScopeModel {
  readonly root = new THREE.Group();
  readonly knobs: Partial<Record<ScopeKnob, THREE.Group>> = {};
  private readonly keys: Partial<Record<PanelKey, THREE.Mesh>> = {};
  /** Its power light. */
  private readonly power: THREE.Mesh;
  /** The screen's picture, also shown large in the inspector. */
  readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly window: THREE.Group;
  private last: ScopeShown = { on: false, paused: false, time: 0, traces: {} };
  /** What each knob turned last, and how far round that setting is: one that turns something else now stays as it is. */
  private readonly turned: Partial<Record<ScopeKnob, { what: string; at: number }>> = {};
  run: ScopeRun = 'run';
  /** When Single was pressed: only a trigger after this counts. */
  private armedAt = -Infinity;
  /** The picture held while stopped, and each channel's recording up to there. */
  private frozen: (Picture & Pick<ScopeShown, 'traces'>) | null = null;
  /** In Normal trigger mode, where the screen ended at the last trigger. */
  private lastEnd: number | null = null;
  /** What each channel measured on the latest picture. */
  measured: Partial<Record<ScopeChannel, Measurements | null>> = {};
  /** The frequencies on the latest picture, if it shows any, and what they were worked out from. */
  private found: { of: string; spectrum: Spectrum | null; peak: Peak | null } = { of: '', spectrum: null, peak: null };
  /** Called after the screen is drawn again. */
  onDraw: (() => void) | null = null;

  constructor(private doc: ScopeDoc) {
    const g = geometries();
    const face = this.face;
    const { panel, legends } = frontOf(face);
    const add = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      parent: THREE.Object3D = this.root,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this.root.add(g.body.clone(), panel.clone());

    this.canvas = document.createElement('canvas');
    this.canvas.width = IMAGE_W;
    this.canvas.height = IMAGE_H;
    this.context = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.window = displayWindow(GLASS, DISPLAY, this.texture, FRONT);
    this.root.add(this.window);

    for (const [k, at] of knobsOf(face)) {
      const group = new THREE.Group();
      const big = isBig(at);
      add(big ? g.bigKnob : g.smallKnob, knobMaterial, group);
      add(big ? g.bigMark : g.smallMark, knobMarkMaterial, group);
      group.position.set(at.x, at.y, FRONT);
      group.userData.control = k;
      this.root.add(group);
      this.knobs[k] = group;
    }
    const key = ({ x, y, w, h }: Key, material: THREE.Material): THREE.Mesh => {
      const size = `${w} ${h}`;
      if (!g.keys.has(size)) g.keys.set(size, keyGeometry(w, h, BUTTON_DEPTH));
      const mesh = add(g.keys.get(size)!, material);
      mesh.position.set(x, y, FRONT);
      return mesh;
    };
    for (const [b, at] of keysOf(face)) {
      const mesh = (this.keys[b] = key(at, b === 'auto' ? KEYS.blue : KEYS.plain));
      mesh.userData.control = b;
      const legend = legends.get(b);
      if (legend) mesh.add(legend.clone());
    }
    this.power = key({ x: -76, y: 11.4, w: 8, h: 4.8 }, KEYS.off);
    add(g.port, portMaterial).position.set(19.5, 11.4, FRONT);
    add(g.portShell, bncMetal).position.set(19.5, 11.4, FRONT);
    for (const [name, t] of Object.entries(face.terminals)) {
      const jack = new THREE.Group();
      if (name === 'GND') {
        add(g.jack, jackMaterial, jack);
        add(g.jackRing, bncPin, jack);
      } else {
        add(g.bnc, bncMetal, jack);
        add(g.bncInsulator, bncInsulator, jack);
        add(g.bncPin, bncPin, jack);
      }
      jack.position.set(t.x, t.y, FRONT);
      this.root.add(jack);
    }
    this.render();
    groundAll(this.root);
  }

  get face(): Face {
    return faceOf(this.doc);
  }

  /** What a key does now: for one under the screen, what the menu over it says. */
  does(key: PanelKey): ScopeControl {
    const k = SOFT.indexOf(key as SoftSpot);
    return k < 0 ? (key as ScopeControl) : softKeys(this.doc)[k].key;
  }

  set(doc: ScopeDoc, tipped = 0): void {
    setPose(this.root, doc, S, tipped);
    this.doc = doc;
    // Endless knobs: each step turns them a little further.
    const step = (list: readonly number[], v: number): number => list.indexOf(v) * (Math.PI / 10);
    const turn = (knob: ScopeKnob, what: string, at: number): void => {
      const group = this.knobs[knob];
      const was = this.turned[knob];
      if (group && (!was || was.what === what)) group.rotation.z += at - (was?.at ?? 0);
      this.turned[knob] = { what, at };
    };
    for (const [knob] of knobsOf(this.face)) {
      const name = knobChannel(doc, knob);
      const channel = name && channelOf(doc, name);
      if (channel && knob.startsWith('volts')) turn(knob, name, step(SCOPE_VOLTS_PER_DIV, channel.voltsPerDiv));
      else if (channel) turn(knob, name, -channel.offset * 0.7);
      else if (knob === 'level') turn(knob, '', -(doc.trigger?.level ?? 0) * 0.6);
      else if (doc.fft) turn(knob, 'fft', step(SCOPE_SPANS, doc.fft.top));
      else turn(knob, 'time', step(SCOPE_TIMEBASES, doc.timebase));
    }
    // A turned knob changes the picture even if no new samples arrive.
    this.render();
  }

  show(shown: ScopeShown): void {
    // Each run starts afresh: what was held from the last one no longer applies.
    if (shown.on && !this.last.on) {
      this.frozen = null;
      this.lastEnd = null;
      if (this.run === 'stop') this.run = 'run';
    }
    this.last = shown;
    this.render();
  }

  /** RUN/STOP: freezes the picture, or carries on. */
  toggleRun(): void {
    if (this.run === 'run') this.freeze();
    else {
      this.run = 'run';
      this.frozen = null;
    }
    this.render();
  }

  /** SINGLE: waits for the next trigger, then holds that picture. */
  single(): void {
    this.run = 'single';
    this.frozen = null;
    this.armedAt = this.last.time;
    this.render();
  }

  /** Holds what's on screen now, and all there was then: the time knob can still show more, or its frequencies. */
  private freeze(): void {
    const view = this.picture();
    const traces: ScopeShown['traces'] = {};
    for (const name of channelsOf(this.doc)) {
      const trace = this.last.traces[name];
      if (trace) traces[name] = { t: trace.t.slice(), v: trace.v.slice(), closeFrom: trace.closeFrom };
    }
    this.frozen = { ...view, traces };
    this.run = 'stop';
  }

  private channels(): Channel[] {
    const { traces } = this.frozen ?? this.last;
    return channelsOf(this.doc).map((name) => ({
      name,
      ...channelOf(this.doc, name),
      trace: traces[name],
      wired: this.last.wired ? !!this.last.wired[name] : true,
      m: null,
      shown: null,
    }));
  }

  private picture(): Picture {
    const { time, traces } = this.last;
    const { trigger = DEFAULT_TRIGGER, timebase: span } = this.doc;
    const trace = traces[trigger.source];
    const { edge, raw, level } = triggerOn(this.doc, trace, time);
    const found = findTrigger(trace, time, span, edge, raw);
    if (found !== null) this.lastEnd = found;
    const normal = trigger.mode === 'normal';
    const end = found ?? (normal ? this.lastEnd : null) ?? time;
    return { end, triggered: found !== null, level, time, heard: normal || this.run === 'single' ? end : time };
  }

  /** The frequencies in a picture. It's drawn again for every edit, and they're only worked out for a new one. */
  private frequencies({ heard, time }: Picture): typeof this.found {
    const { fft } = this.doc;
    const { traces } = this.frozen ?? this.last;
    const of = fft && this.last.on ? [fft.source, fft.top, heard, !!this.frozen].join() : '';
    if (this.found.of === of) return this.found;
    const trace = fft && traces[fft.source];
    // A trigger on another channel may have come before the part of this one that was read closely.
    const found = of && fft ? (spectrum(trace, heard, fft.top) ?? spectrum(trace, time, fft.top)) : null;
    return (this.found = { of, spectrum: found, peak: strongest(found) });
  }

  /** The strongest frequency on the screen, if it shows them. */
  get peak(): Peak | null {
    return this.found.peak;
  }

  render(): void {
    const s = this.last;
    let view: Picture;
    if (this.frozen) {
      // Its trigger's level can still be moved, or turned over with its channel.
      const { traces, time } = this.frozen;
      const { source } = this.doc.trigger ?? DEFAULT_TRIGGER;
      view = { ...this.frozen, level: triggerOn(this.doc, traces[source], time).level };
    } else {
      view = this.picture();
      // Waiting for one trigger: once one comes after Single was pressed, hold it.
      if (this.run === 'single' && s.on && view.triggered && view.end - this.doc.timebase / 2 > this.armedAt) {
        this.freeze();
        view = this.frozen!;
      }
    }
    const channels = this.channels();
    for (const ch of channels) {
      const m = s.on && ch.on && ch.wired ? measureScreen(ch.trace, view.end - this.doc.timebase, view.end) : null;
      ch.m = m && ch.flipped ? flipped(m) : m;
      ch.shown = ch.m && ch.ac ? acCoupled(ch.m) : ch.m;
    }
    this.measured = Object.fromEntries(channels.map((ch) => [ch.name, ch.shown]));
    drawScreen(this.context, s, this.doc, this.run, view, channels, this.frequencies(view));
    this.texture.needsUpdate = true;
    const light = (key: PanelKey, material: THREE.Material): void => {
      const mesh = this.keys[key];
      if (mesh) mesh.material = material;
    };
    light('run', !s.on ? KEYS.off : this.run === 'stop' ? KEYS.red : KEYS.green);
    light('single', s.on && this.run === 'single' ? KEYS.amber : KEYS.off);
    light('fft', this.doc.fft ? KEYS.green : KEYS.off);
    const waits = this.doc.trigger?.mode === 'normal';
    light('modeAuto', waits ? KEYS.off : KEYS.green);
    light('modeNormal', waits ? KEYS.green : KEYS.off);
    const chosen = this.doc.channels === 4 ? chosenOf(this.doc) : null;
    for (const { name, on } of channels) {
      const lit = !chosen || name === chosen ? channelLit : channelOn;
      light(`channel${channelNumber(name)}`, on ? lit[name] : KEYS.off);
    }
    this.power.material = s.on ? KEYS.green : KEYS.off;
    this.onDraw?.();
  }

  dispose(): void {
    disposeWindow(this.window);
  }
}

/* ----------------------------------------------------------------------------- layer --- */

/** What of the desk a scope answers for under the pointer, as its own model has it. */
const ROOM = new THREE.Box3(
  new THREE.Vector3(-S.x / 2, 0, -S.z / 2),
  new THREE.Vector3(S.x / 2, S.y + 4, FRONT + KNOB_DEPTH),
);

/** What wires keep out of: the case, and room over it. */
export const scopeObstacle = (at: { x: number; z: number }, lying = false): Obstacle =>
  lying
    ? lyingObstacle(at, S, KNOB_DEPTH)
    : boxObstacle(at.x - S.x / 2, at.x + S.x / 2, at.z - S.z / 2, at.z + S.z / 2, S.y + 8, 0);

/** Every scope on the desk. */
export class ScopeLayer extends THREE.Group {
  private readonly models = new Map<Id, ScopeModel>();
  private readonly raycaster = new THREE.Raycaster();
  private docs: readonly ScopeDoc[] = [];
  /** Whether they lie on their backs (see pose.ts), and how far they've got: 0 standing, 1 lying. */
  private lying = false;
  private tipped = 0;

  update(docs: readonly ScopeDoc[]): void {
    this.docs = docs.slice();
    const seen = new Set<Id>();
    for (const doc of docs) {
      seen.add(doc.id);
      let model = this.models.get(doc.id);
      // Another circuit's may go by the same id, and be the other kind.
      if (model && model.face !== faceOf(doc)) {
        this.drop(doc.id, model);
        model = undefined;
      }
      if (!model) {
        model = new ScopeModel(doc);
        this.models.set(doc.id, model);
        this.add(model.root);
      }
      model.set(doc, this.tipped);
    }
    for (const [id, model] of this.models) if (!seen.has(id)) this.drop(id, model);
  }

  private drop(id: Id, model: ScopeModel): void {
    this.remove(model.root);
    model.dispose();
    this.models.delete(id);
  }

  lay(lying: boolean, tipped = lying ? 1 : 0): void {
    this.lying = lying;
    this.tipped = tipped;
    for (const doc of this.docs) {
      const root = this.models.get(doc.id)?.root;
      if (root) setPose(root, doc, S, tipped);
    }
  }

  show(id: Id, shown: ScopeShown): void {
    this.models.get(id)?.show(shown);
  }

  toggleRun(id: Id): void {
    this.models.get(id)?.toggleRun();
  }

  single(id: Id): void {
    this.models.get(id)?.single();
  }

  runState(id: Id): ScopeRun | null {
    return this.models.get(id)?.run ?? null;
  }

  /** The screen's picture, for showing it large. */
  screen(id: Id): HTMLCanvasElement | null {
    return this.models.get(id)?.canvas ?? null;
  }

  measurements(id: Id): ScopeModel['measured'] | null {
    return this.models.get(id)?.measured ?? null;
  }

  /** The strongest frequency a scope's screen shows, while it shows them. */
  peak(id: Id): Peak | null {
    return this.models.get(id)?.peak ?? null;
  }

  /** Called whenever a scope's screen is drawn again. */
  onDraw(id: Id, fn: (() => void) | null): void {
    const model = this.models.get(id);
    if (model) model.onDraw = fn;
  }

  /** The scope under the ray, and which knob or button if it's on one. */
  pick(ray: THREE.Ray): ScopeHit | null {
    let best: ScopeHit | null = null;
    const hit = new THREE.Vector3();
    for (const [id, model] of this.models) {
      const own = rayOn(model.root, ray);
      if (!own.intersectBox(ROOM, hit)) continue;
      const distance = hit.distanceTo(own.origin);
      if (best && distance >= best.distance) continue;
      // What's really under the ray first: a knob stands in front of the key below it, and the case in front
      // of both from behind.
      let under = controlUnder<PanelKey | ScopeKnob>(this.raycaster, ray, model.root);
      // Then a little room round each, for the front as seen from the front.
      const at = (depth: number): THREE.Vector3 | null =>
        own.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(FRONT + depth)), new THREE.Vector3());
      const fromFront = own.direction.z < 0;
      const knobFace = fromFront && !under ? at(KNOB_DEPTH * 0.6) : null;
      if (knobFace)
        for (const [k, c] of knobsOf(model.face))
          if (Math.hypot(knobFace.x - c.x, knobFace.y - c.y) < c.r + 0.8) under = k;
      const buttonFace = fromFront && !under ? at(BUTTON_DEPTH) : null;
      if (buttonFace)
        for (const [b, c] of keysOf(model.face))
          if (Math.abs(buttonFace.x - c.x) < c.w / 2 + 0.5 && Math.abs(buttonFace.y - c.y) < c.h / 2 + 0.5) under = b;
      // Which half of a knob: by where the ray meets its face.
      const knob = under && isScopeKnob(under) ? model.face.knobs[under] : null;
      const side = knob ? ((at(depthOf(knob)) ?? hit).x < knob.x ? -1 : 1) : undefined;
      const control = under && (isScopeKnob(under) ? under : model.does(under));
      best = { id, control, ...(side ? { side } : {}), distance, point: ray.at(distance, new THREE.Vector3()) };
    }
    return best;
  }

  /** Grows `box` to take in every scope, or just `only`: once they have settled, or tipped this far. */
  expand(box: THREE.Box3, only?: Id, tipped = this.lying ? 1 : 0): void {
    for (const doc of this.docs) if (!only || doc.id === only) box.union(boxOf(doc, S, tipped, 4, 10));
  }

  /** Where one of its sockets is, once it has settled or tipped this far; null for one it hasn't got. */
  post(scope: ScopeDoc, name: ScopeTerminalName, tipped = this.lying ? 1 : 0): THREE.Vector3 | null {
    const at = terminalsOf(scope)[name];
    return at ? pointOn(scope, S, at, tipped) : null;
  }
}
