// A bench oscilloscope on the desk, laid out like a small two-channel digital scope (a Siglent SDS1202X-E is
// the one it follows): a large screen on the left with soft keys under it for the menu along the screen's
// foot, and on the right the run keys, the time and trigger knobs, and for each channel its scale knob, its
// key and its position knob, joined by a line in its colour, over its input. The knobs are endless encoders:
// the screen says what they're set to.
//
// The screen is drawn into a canvas (the 3D screen's texture), which the inspector also shows large.

import * as THREE from 'three';
import { canvasFont } from '../fonts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Id, ScopeDoc } from '../engine/circuit';
import {
  acCoupled,
  autoLevel,
  DEFAULT_TRIGGER,
  findTrigger,
  formatFrequency,
  formatTime,
  formatVolts,
  measure,
  sampleBefore,
  SCOPE_DIV_X,
  SCOPE_DIV_Y,
  SCOPE_SIZE as S,
  SCOPE_TERMINALS,
  SCOPE_TIMEBASES,
  SCOPE_VOLTS_PER_DIV,
  valueAt,
  type Measurements,
  type Samples,
  type ScopeChannel,
  type ScopeTerminalName,
  type ScopeTrigger,
} from '../engine/scope';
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

export type ScopeKnob = 'time' | 'level' | 'volts1' | 'volts2' | 'position1' | 'position2';
/** The soft keys under the screen, left to right: each steps the setting the menu over it shows. */
export const SOFT_KEYS = ['source', 'slope', 'mode', 'coupling1', 'coupling2'] as const;
export type SoftKey = (typeof SOFT_KEYS)[number];
export type ScopeButton = 'run' | 'single' | 'auto' | 'channel1' | 'channel2' | SoftKey;
export type ScopeControl = ScopeKnob | ScopeButton;

/** The display, and the black glass round it. */
const DISPLAY = { x: -28, y: 61, w: 103, h: 64 };
const GLASS = { x: -28, y: 61, w: 111, h: 71 };

// Two columns of controls, each over its channel's input.
const LEFT = SCOPE_TERMINALS.CH1.x;
const RIGHT = SCOPE_TERMINALS.CH2.x;
const MIDDLE = (LEFT + RIGHT) / 2;
const ROW = { keys: TOP - 5.8, sweep: 75.4, volts: 55.8, channel: 46, position: 36.6 };
export const SCOPE_KNOBS: Record<ScopeKnob, { x: number; y: number; r: number }> = {
  time: { x: LEFT, y: ROW.sweep, r: 5 },
  level: { x: RIGHT, y: ROW.sweep, r: 3.7 },
  volts1: { x: LEFT, y: ROW.volts, r: 5 },
  volts2: { x: RIGHT, y: ROW.volts, r: 5 },
  position1: { x: LEFT, y: ROW.position, r: 3.7 },
  position2: { x: RIGHT, y: ROW.position, r: 3.7 },
};
const soft = (k: number): { x: number; y: number; w: number; h: number } => ({
  x: DISPLAY.x + DISPLAY.w * ((k + 0.5) / SOFT_KEYS.length - 0.5),
  y: 19.6,
  w: 13,
  h: 4.6,
});
export const SCOPE_BUTTONS: Record<ScopeButton, { x: number; y: number; w: number; h: number }> = {
  run: { x: MIDDLE - 16, y: ROW.keys, w: 13.5, h: 6.6 },
  single: { x: MIDDLE, y: ROW.keys, w: 13.5, h: 6.6 },
  auto: { x: MIDDLE + 16, y: ROW.keys, w: 13.5, h: 6.6 },
  channel1: { x: LEFT, y: ROW.channel, w: 8, h: 4.8 },
  channel2: { x: RIGHT, y: ROW.channel, w: 8, h: 4.8 },
  source: soft(0),
  slope: soft(1),
  mode: soft(2),
  coupling1: soft(3),
  coupling2: soft(4),
};
/** What's on the keys that have something printed on them: the text and its height, mm. */
const LEGENDS: Partial<Record<ScopeButton, [string, number]>> = {
  run: ['Run\nStop', 2],
  single: ['Single', 2.1],
  auto: ['Auto\nSetup', 2],
  channel1: ['1', 3.1],
  channel2: ['2', 3.1],
};
const depthOf = (knob: ScopeKnob): number => (SCOPE_KNOBS[knob].r > 4.5 ? KNOB_DEPTH : SMALL_DEPTH);

/* --------------------------------------------------------------------------- screen --- */

const SCREEN_PX = 9;
const IMAGE_W = Math.round(DISPLAY.w * SCREEN_PX);
const IMAGE_H = Math.round(DISPLAY.h * SCREEN_PX);
/** Status along the top, the soft keys' menu along the bottom, the channels down the right; the graticule between. */
const TOP_BAR = 38;
const MENU = 66;
const SIDE_W = 176;
const EDGE = 26;
const GRID = (() => {
  const w = Math.floor((IMAGE_W - SIDE_W - EDGE - 8) / SCOPE_DIV_X) * SCOPE_DIV_X;
  const h = Math.floor((IMAGE_H - TOP_BAR - MENU - 14) / SCOPE_DIV_Y) * SCOPE_DIV_Y;
  return { x: EDGE, y: TOP_BAR + 4, w, h };
})();

/**
 * Each trace is the colour of its input. They're Siglent's, off the maker's photos of the scope this one follows: a lemon
 * yellow and a magenta on the screen, and the same yellow and a paler pink printed on the panel. Blue is its third channel.
 */
const TRACE: Record<ScopeChannel, string> = { CH1: '#f4ef3a', CH2: '#f468e4' };
export const CHANNEL_PRINT: Record<ScopeChannel, string> = { CH1: '#e7dd21', CH2: '#f397c5' };
const INK = '#eef0f1';
const DIM = '#8d949a';
const BAR = '#3b3e42';
const CYAN = '#1fb6ea';

export interface ScopeShown {
  on: boolean;
  paused: boolean;
  time: number;
  ch1?: Samples;
  ch2?: Samples;
  /** Which inputs have a wire to something in the circuit. */
  wired?: { GND: boolean; CH1: boolean; CH2: boolean };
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

/** What the screen shows for one channel: its recording on screen and what's measured of it. */
interface Channel {
  name: ScopeChannel;
  trace?: Samples;
  voltsPerDiv: number;
  offset: number;
  on: boolean;
  ac: boolean;
  wired: boolean;
  /** Measured of the signal as it comes in; `shown` is after its coupling. */
  m: Measurements | null;
  shown: Measurements | null;
}

/** Run state: running, stopped (holding the last picture), or waiting for one trigger. */
export type ScopeRun = 'run' | 'stop' | 'single';

/** Pixel height of 1 V on a channel, and where its 0 V line is. */
function vertical(ch: Channel): { zero: number; perVolt: number } {
  const perDiv = GRID.h / SCOPE_DIV_Y;
  return { zero: GRID.y + GRID.h / 2 - ch.offset * perDiv, perVolt: perDiv / ch.voltsPerDiv };
}

/**
 * Draws a recording as straight lines between its samples. Where many samples fall in one column
 * of pixels it draws their whole spread there, so a fast signal on a slow time base shows as the
 * band it fills instead of a few samples picked out of it.
 */
function wave(
  g: CanvasRenderingContext2D,
  ch: Channel,
  end: number,
  span: number,
  shift: number,
  color: string,
  width: number,
): void {
  const trace = ch.trace;
  if (!trace?.t.length) return;
  const start = end - span;
  const { zero, perVolt } = vertical(ch);
  const xOf = (t: number): number => GRID.x + ((t - start) / span) * GRID.w;
  const yOf = (v: number): number => zero - (v - shift) * perVolt;
  g.save();
  g.beginPath();
  g.rect(GRID.x, GRID.y, GRID.w, GRID.h);
  g.clip();
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.beginPath();
  let drawing = false;
  let column = NaN;
  let lo = 0;
  let hi = 0;
  let last = 0;
  const flush = (): void => {
    if (Number.isNaN(column)) return;
    g.lineTo(column, yOf(lo));
    g.lineTo(column, yOf(hi));
    g.lineTo(column, yOf(last));
  };
  const point = (t: number, v: number): void => {
    if (!Number.isFinite(v)) {
      flush();
      column = NaN;
      drawing = false;
      return;
    }
    const x = xOf(t);
    const c = Math.round(x);
    if (drawing && c === column) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      last = v;
      return;
    }
    flush();
    if (drawing) g.lineTo(x, yOf(v));
    else g.moveTo(x, yOf(v));
    drawing = true;
    column = c;
    lo = hi = last = v;
  };
  point(start, valueAt(trace, start));
  for (let i = Math.max(0, sampleBefore(trace, start) + 1); i < trace.t.length && trace.t[i] < end; i++)
    point(trace.t[i], trace.v[i]);
  point(end, valueAt(trace, end));
  flush();
  g.stroke();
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

/** Everything the screen shows, drawn into `g` (IMAGE_W × IMAGE_H). */
function drawScreen(
  g: CanvasRenderingContext2D,
  s: ScopeShown,
  doc: ScopeDoc,
  run: ScopeRun,
  view: { end: number; triggered: boolean; level: number },
  channels: Channel[],
): void {
  g.fillStyle = '#000000';
  g.fillRect(0, 0, IMAGE_W, IMAGE_H);
  graticule(g);
  const span = doc.timebase;
  const trigger = doc.trigger ?? DEFAULT_TRIGGER;
  const source = channels.find((c) => c.name === trigger.source)!;

  if (s.on) {
    for (const ch of channels) {
      if (!ch.on || !ch.trace) continue;
      const shift = ch.ac && ch.m ? ch.m.mean : 0;
      // A soft glow under a crisp line.
      g.globalAlpha = 0.16;
      wave(g, ch, view.end, span, shift, TRACE[ch.name], 9);
      g.globalAlpha = 1;
      wave(g, ch, view.end, span, shift, TRACE[ch.name], 2.8);
    }
  }
  for (const ch of channels)
    if (ch.on) flag(g, 'left', vertical(ch).zero, TRACE[ch.name], ch.name === 'CH1' ? '1' : '2');
  if (source.on)
    flag(
      g,
      'right',
      vertical(source).zero - (view.level - (source.ac && source.m ? source.m.mean : 0)) * vertical(source).perVolt,
      TRACE[source.name],
      '',
    );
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
  text(`M ${formatTime(span / SCOPE_DIV_X)}/`, x, midY, INK);
  if (source.on && source.m && Number.isFinite(source.m.frequency))
    text(`f = ${formatFrequency(source.m.frequency)}`, IMAGE_W - 12, midY, TRACE[source.name], 23, 'right');
  // The trigger point, at the middle of the screen.
  g.fillStyle = CYAN;
  g.beginPath();
  g.moveTo(GRID.x + GRID.w / 2 - 10, TOP_BAR);
  g.lineTo(GRID.x + GRID.w / 2 + 10, TOP_BAR);
  g.lineTo(GRID.x + GRID.w / 2, TOP_BAR + 13);
  g.closePath();
  g.fill();

  // Down the right: the trigger, then each channel's scale and what's measured of it.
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
  const tint = TRACE[trigger.source];
  box(y, 100);
  text('Trigger', left, y + 20, tint);
  chip(trigger.source, y + 20, tint);
  edgeSign(g, left + 12, y + 50, trigger.edge === 'rise', tint);
  text(trigger.mode === 'normal' ? 'Normal' : 'Auto', right, y + 50, tint, 22, 'right');
  text('L', left, y + 80, tint);
  text(formatVolts(view.level), right, y + 80, tint, 23, 'right');
  y += 108;
  for (const ch of channels) {
    const h = 154;
    const color = ch.on ? TRACE[ch.name] : DIM;
    box(y, h);
    text(ch.name, left, y + 20, color);
    chip(ch.on ? (ch.ac ? 'AC' : 'DC') : 'Off', y + 20, color, ch.on);
    if (ch.on) {
      text(`${formatVolts(ch.voltsPerDiv)}/`, right, y + 50, INK, 23, 'right');
      const rows: [string, string][] = !ch.wired
        ? [['Not connected', '']]
        : !s.on || !ch.shown
          ? []
          : [
              ['Vpp', formatVolts(ch.shown.pp)],
              Number.isFinite(ch.shown.frequency)
                ? ['Freq', formatFrequency(ch.shown.frequency)]
                : ['Mean', formatVolts(ch.shown.mean)],
            ];
      rows.forEach(([name, value], i) => {
        text(name, left, y + 92 + i * 32, DIM, 21);
        text(value, right, y + 92 + i * 32, INK, 23, 'right');
      });
    }
    y += h + 8;
  }

  // Along the bottom, what each soft key under the screen changes and what it's set to.
  const menu: [string, string][] = [
    ['Trigger on', trigger.source],
    ['Slope', trigger.edge === 'rise' ? 'Rising' : 'Falling'],
    ['Mode', trigger.mode === 'normal' ? 'Normal' : 'Auto'],
    ['CH1 coupling', doc.ac1 ? 'AC' : 'DC'],
    ['CH2 coupling', doc.ac2 ? 'AC' : 'DC'],
  ];
  const cell = IMAGE_W / menu.length;
  menu.forEach(([name, value], i) => {
    g.fillStyle = BAR;
    g.beginPath();
    g.roundRect(i * cell + 3, IMAGE_H - MENU + 2, cell - 6, MENU - 4, 5);
    g.fill();
    text(name, (i + 0.5) * cell, IMAGE_H - MENU + 21, INK, 21, 'center');
    text(value, (i + 0.5) * cell, IMAGE_H - MENU + 47, CYAN, 23, 'center');
  });

  // What's missing, in the middle of the screen.
  const note = !s.on
    ? 'Turn the power on to see signals'
    : s.wired && !s.wired.GND
      ? 'Connect GND to the circuit’s ground'
      : s.wired && !s.wired.CH1 && !s.wired.CH2
        ? 'Wire CH1 or CH2 to a signal'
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
/** A channel's key is lit in its colour while it's shown. */
const channelKey: Record<ScopeChannel, THREE.MeshStandardMaterial> = {
  CH1: new THREE.MeshStandardMaterial({ color: 0xf6e833, roughness: 0.45, emissive: 0xf6e833, emissiveIntensity: 0.4 }),
  CH2: new THREE.MeshStandardMaterial({ color: 0xf58cc4, roughness: 0.45, emissive: 0xf58cc4, emissiveIntensity: 0.4 }),
};
for (const m of [...Object.values(KEYS), ...Object.values(channelKey)]) grounded(m, 'foot');

let shared: {
  body: THREE.Group;
  panel: THREE.Mesh;
  legends: Map<ScopeButton, THREE.Mesh>;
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

/** The front panel's printing: the shaded groups of controls, each channel's line, and names. */
function print(g: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, px: number): void {
  const area = (x0: number, x1: number, y0: number, y1: number): void => {
    g.fillStyle = PANEL_INK.area;
    g.beginPath();
    g.roundRect(X(x0), Y(y1), (x1 - x0) * px, (y1 - y0) * px, 1.6 * px);
    g.fill();
  };
  const label = (text: string, x: number, y: number, mm = 1.9, color: string = PANEL_INK.text): void =>
    panelText(g, text, X(x), Y(y), mm, color);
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
    g.beginPath();
    g.ellipse(X(x), Y(ROW.channel), 5 * px, 3.3 * px, 0, 0, 2 * Math.PI);
    g.fill();
    g.fillRect(X(x - 5), Y(28.4), 10 * px, 0.9 * px);
    label(name, x, 25.6, 2.2);
  }
  label('GND', MIDDLE, 25.6, 2.2);
  // Whose it is, under the screen.
  g.textAlign = 'left';
  label('BREDBORD', -66, 11.4, 3.4);
  label('Two-channel digital oscilloscope', -48.4, 11.3, 1.9, PANEL_INK.soft);
  g.textAlign = 'center';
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

function geometries(): NonNullable<typeof shared> {
  if (shared) return shared;
  const keys = new Map<string, THREE.BufferGeometry>();
  for (const { w, h } of Object.values(SCOPE_BUTTONS))
    if (!keys.has(`${w} ${h}`)) keys.set(`${w} ${h}`, keyGeometry(w, h, BUTTON_DEPTH));
  const along = (g: THREE.BufferGeometry, z: number): THREE.BufferGeometry => g.rotateX(Math.PI / 2).translate(0, 0, z);
  const ring = [
    [1.3, 1],
    [2, 1],
    [2, 4],
    [1.3, 4],
    [1.3, 1],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  const legends = new Map<ScopeButton, THREE.Mesh>();
  for (const [b, [text, mm]] of Object.entries(LEGENDS) as [ScopeButton, [string, number]][]) {
    const { w, h } = SCOPE_BUTTONS[b];
    legends.set(b, keyLegend(text, w, h, BUTTON_DEPTH, mm, b === 'auto' ? '#ffffff' : PANEL_INK.text));
  }
  shared = {
    body: instrumentCase(S, true),
    panel: printedPanel(S, print),
    legends,
    bigKnob: ribbedKnob(5, KNOB_DEPTH),
    smallKnob: ribbedKnob(3.7, SMALL_DEPTH),
    bigMark: knobLine(5, KNOB_DEPTH),
    smallMark: knobLine(3.7, SMALL_DEPTH),
    keys,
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
  readonly knobs = {} as Record<ScopeKnob, THREE.Group>;
  readonly buttons = {} as Record<ScopeButton, THREE.Mesh>;
  /** Its power light. */
  private readonly power: THREE.Mesh;
  /** The screen's picture, also shown large in the inspector. */
  readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly window: THREE.Group;
  private doc: ScopeDoc = { id: '', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2 };
  private last: ScopeShown = { on: false, paused: false, time: 0 };
  run: ScopeRun = 'run';
  /** When Single was pressed: only a trigger after this counts. */
  private armedAt = -Infinity;
  /** The picture held while stopped: each channel's recording on screen then, and where the screen ended. */
  private frozen: { end: number; ch1?: Samples; ch2?: Samples; level: number; triggered: boolean } | null = null;
  /** In Normal trigger mode, where the screen ended at the last trigger. */
  private lastEnd: number | null = null;
  /** What each channel measured on the latest picture. */
  measured: { CH1: Measurements | null; CH2: Measurements | null } = { CH1: null, CH2: null };
  /** Called after the screen is drawn again. */
  onDraw: (() => void) | null = null;

  constructor() {
    const g = geometries();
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
    this.root.add(g.body.clone(), g.panel.clone());

    this.canvas = document.createElement('canvas');
    this.canvas.width = IMAGE_W;
    this.canvas.height = IMAGE_H;
    this.context = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.window = displayWindow(GLASS, DISPLAY, this.texture, FRONT);
    this.root.add(this.window);

    for (const k of Object.keys(SCOPE_KNOBS) as ScopeKnob[]) {
      const group = new THREE.Group();
      const big = depthOf(k) === KNOB_DEPTH;
      add(big ? g.bigKnob : g.smallKnob, knobMaterial, group);
      add(big ? g.bigMark : g.smallMark, knobMarkMaterial, group);
      group.position.set(SCOPE_KNOBS[k].x, SCOPE_KNOBS[k].y, FRONT);
      group.userData.control = k;
      this.root.add(group);
      this.knobs[k] = group;
    }
    const key = (at: { x: number; y: number; w: number; h: number }, material: THREE.Material): THREE.Mesh => {
      const mesh = add(g.keys.get(`${at.w} ${at.h}`)!, material);
      mesh.position.set(at.x, at.y, FRONT);
      return mesh;
    };
    for (const b of Object.keys(SCOPE_BUTTONS) as ScopeButton[]) {
      const at = SCOPE_BUTTONS[b];
      this.buttons[b] = key(at, b === 'auto' ? KEYS.blue : b === 'single' ? KEYS.off : KEYS.plain);
      this.buttons[b].userData.control = b;
      const legend = g.legends.get(b);
      if (legend) this.buttons[b].add(legend.clone());
    }
    this.power = key({ x: -76, y: 11.4, w: 8, h: 4.8 }, KEYS.off);
    add(g.port, portMaterial).position.set(19.5, 11.4, FRONT);
    add(g.portShell, bncMetal).position.set(19.5, 11.4, FRONT);
    for (const [name, t] of Object.entries(SCOPE_TERMINALS) as [ScopeTerminalName, { x: number; y: number }][]) {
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

  set(doc: ScopeDoc, tipped = 0): void {
    setPose(this.root, doc, S, tipped);
    this.doc = doc;
    // Endless knobs: each step turns them a little further.
    const turn = (list: readonly number[], v: number): number => -list.indexOf(v) * (Math.PI / 10);
    this.knobs.time.rotation.z = -turn(SCOPE_TIMEBASES, doc.timebase);
    this.knobs.volts1.rotation.z = -turn(SCOPE_VOLTS_PER_DIV, doc.voltsPerDiv);
    this.knobs.volts2.rotation.z = -turn(SCOPE_VOLTS_PER_DIV, doc.voltsPerDiv2 ?? doc.voltsPerDiv);
    this.knobs.level.rotation.z = -(doc.trigger?.level ?? 0) * 0.6;
    this.knobs.position1.rotation.z = -(doc.offset1 ?? 0) * 0.7;
    this.knobs.position2.rotation.z = -(doc.offset2 ?? 0) * 0.7;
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

  /** Holds what's on screen now. */
  private freeze(): void {
    const view = this.picture();
    const cut = (trace?: Samples): Samples | undefined => {
      if (!trace) return undefined;
      const from = Math.max(0, sampleBefore(trace, view.end - this.doc.timebase));
      const to = sampleBefore(trace, view.end) + 2;
      return { t: trace.t.slice(from, to), v: trace.v.slice(from, to) };
    };
    this.frozen = {
      end: view.end,
      ch1: cut(this.last.ch1),
      ch2: cut(this.last.ch2),
      level: view.level,
      triggered: view.triggered,
    };
    this.run = 'stop';
  }

  private channels(): Channel[] {
    const d = this.doc;
    const s = this.frozen ?? this.last;
    return (['CH1', 'CH2'] as const).map((name) => {
      const one = name === 'CH1';
      return {
        name,
        trace: one ? s.ch1 : s.ch2,
        voltsPerDiv: one ? d.voltsPerDiv : (d.voltsPerDiv2 ?? d.voltsPerDiv),
        offset: (one ? d.offset1 : d.offset2) ?? 0,
        on: !(one ? d.off1 : d.off2),
        ac: !!(one ? d.ac1 : d.ac2),
        wired: this.last.wired?.[name] ?? true,
        m: null,
        shown: null,
      };
    });
  }

  /** Where the picture ends and whether a trigger put it there, and the trigger level in use. */
  private picture(): { end: number; triggered: boolean; level: number } {
    const s = this.last;
    const trigger: ScopeTrigger = this.doc.trigger ?? DEFAULT_TRIGGER;
    const span = this.doc.timebase;
    const trace = trigger.source === 'CH1' ? s.ch1 : s.ch2;
    const level = trigger.level ?? (trace ? autoLevel(trace, s.time, span) : 0);
    const end = findTrigger(trace, s.time, span, trigger.edge, level);
    if (end !== null) {
      this.lastEnd = end;
      return { end, triggered: true, level };
    }
    if (trigger.mode === 'normal' && this.lastEnd !== null) return { end: this.lastEnd, triggered: false, level };
    return { end: s.time, triggered: false, level };
  }

  render(): void {
    const s = this.last;
    let view: { end: number; triggered: boolean; level: number };
    if (this.frozen) view = this.frozen;
    else {
      view = this.picture();
      // Waiting for one trigger: once one comes after Single was pressed, hold it.
      if (this.run === 'single' && s.on && view.triggered && view.end - this.doc.timebase / 2 > this.armedAt) {
        this.freeze();
        view = this.frozen!;
      }
    }
    const channels = this.channels();
    for (const ch of channels) {
      ch.m = s.on && ch.on && ch.wired ? measure(ch.trace, view.end - this.doc.timebase, view.end) : null;
      ch.shown = ch.m && ch.ac ? acCoupled(ch.m) : ch.m;
    }
    this.measured = { CH1: channels[0].shown, CH2: channels[1].shown };
    drawScreen(this.context, s, this.doc, this.run, view, channels);
    this.texture.needsUpdate = true;
    this.buttons.run.material = !s.on ? KEYS.off : this.run === 'stop' ? KEYS.red : KEYS.green;
    this.buttons.single.material = s.on && this.run === 'single' ? KEYS.amber : KEYS.off;
    this.buttons.channel1.material = channels[0].on ? channelKey.CH1 : KEYS.off;
    this.buttons.channel2.material = channels[1].on ? channelKey.CH2 : KEYS.off;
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
      if (!model) {
        model = new ScopeModel();
        this.models.set(doc.id, model);
        this.add(model.root);
      }
      model.set(doc, this.tipped);
    }
    for (const [id, model] of this.models) {
      if (seen.has(id)) continue;
      this.remove(model.root);
      model.dispose();
      this.models.delete(id);
    }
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
      let control = controlUnder<ScopeControl>(this.raycaster, ray, model.root);
      // Then a little room round each, for the front as seen from the front.
      const at = (depth: number): THREE.Vector3 | null =>
        own.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(FRONT + depth)), new THREE.Vector3());
      const fromFront = own.direction.z < 0;
      const knobFace = fromFront && !control ? at(KNOB_DEPTH * 0.6) : null;
      if (knobFace)
        for (const [k, c] of Object.entries(SCOPE_KNOBS) as [ScopeKnob, (typeof SCOPE_KNOBS)[ScopeKnob]][])
          if (Math.hypot(knobFace.x - c.x, knobFace.y - c.y) < c.r + 0.8) control = k;
      const buttonFace = fromFront && !control ? at(BUTTON_DEPTH) : null;
      if (buttonFace)
        for (const [b, c] of Object.entries(SCOPE_BUTTONS) as [ScopeButton, (typeof SCOPE_BUTTONS)[ScopeButton]][])
          if (Math.abs(buttonFace.x - c.x) < c.w / 2 + 0.5 && Math.abs(buttonFace.y - c.y) < c.h / 2 + 0.5) control = b;
      // Which half of a knob: by where the ray meets its face.
      const knob = control && control in SCOPE_KNOBS ? (control as ScopeKnob) : null;
      const side = knob ? ((at(depthOf(knob)) ?? hit).x < SCOPE_KNOBS[knob].x ? -1 : 1) : undefined;
      best = { id, control, ...(side ? { side } : {}), distance, point: ray.at(distance, new THREE.Vector3()) };
    }
    return best;
  }

  /** Grows `box` to take in every scope, or just `only`: once they have settled, or tipped this far. */
  expand(box: THREE.Box3, only?: Id, tipped = this.lying ? 1 : 0): void {
    for (const doc of this.docs) if (!only || doc.id === only) box.union(boxOf(doc, S, tipped, 4, 10));
  }

  /** Where one of its sockets is: once it has settled, or tipped this far. */
  post(at: { x: number; z: number }, name: ScopeTerminalName, tipped = this.lying ? 1 : 0): THREE.Vector3 {
    return pointOn(at, S, SCOPE_TERMINALS[name], tipped);
  }
}

/** A scope on its own, for the parts panel picture: a square wave and a sine across the screen. */
export function scopePreview(): THREE.Group {
  const model = new ScopeModel();
  model.set({ id: 'preview', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2, voltsPerDiv2: 2 });
  const t: number[] = [];
  for (let i = 0; i <= 400; i++) t.push(i * 0.0005);
  model.show({
    on: true,
    paused: false,
    time: 0.2,
    ch1: { t, v: t.map((x) => (Math.floor(x / 0.025) % 2 ? 0 : 5)) },
    ch2: { t, v: t.map((x) => 2.5 + 1.8 * Math.sin((x / 0.05) * Math.PI * 2)) },
  });
  return model.root;
}
