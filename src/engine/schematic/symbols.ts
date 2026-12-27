// Each part's schematic symbol, drawn at its own origin on the sheet's 10-unit grid with its pin ends
// on grid points. Two-legged parts are drawn lying left to right and turned by the layout; chips are
// boxes with their inputs on the left and outputs on the right, and logic chips show their gates.

import { BATTERIES } from '../batteries';
import type { GeneratorDoc, PartDoc } from '../circuit';
import { isSound, WAVE_NAMES } from '../generator';
import {
  buttonPairs,
  ebc,
  formatFarads,
  formatHenries,
  formatSpeed,
  type PartDef,
  PARTS,
  speedOf,
  type TransistorDef,
} from '../parts';
import { formatFrequency, formatVolts } from '../scope';
import { CHIP_MODELS, GATE_LAYOUTS, type GateLayout } from '../sim/chips';
import { KAPPA, Pen, primBox, type Box, type Prim } from './draw';
import { pinNames } from './nets';
import { roomFor, splitBars } from './text';

/** The sheet's grid. Pin ends, symbol origins and wires all sit on it. */
export const G = 10;
/** Spacing of a chip's pins. Two grid steps, so a wire can run between neighbours. */
export const PITCH = 20;

export const SIZE = { ref: 10, value: 8.5, pin: 7, net: 7.5, power: 7.5 } as const;

/** Directions, clockwise from right: 0 right, 1 down, 2 left, 3 up. */
export type Dir = 0 | 1 | 2 | 3;
export const DX = [1, 0, -1, 0] as const;
export const DY = [0, 1, 0, -1] as const;

export interface SymPin {
  /** The part's pins this end stands for (a push button's two joined legs are one end). */
  pins: number[];
  x: number;
  y: number;
  /** Which way the lead points out of the symbol. */
  dir: Dir;
}

export interface Sym {
  prims: Prim[];
  pins: SymPin[];
  /** Where the reference and value go: by a box's corners, or on a side of the symbol no pin leaves from. */
  labels: 'side' | 'chip';
  /** The body, for chips: labels sit along its corners. */
  body?: Box;
  /** May be turned a quarter (two-legged parts). */
  turns: boolean;
  value: string;
}

/** "470", "4.7k", "1M": a resistor's value as schematics print it. */
export function ohmsShort(ohms: number): string {
  const t = (v: number): string => String(Number(v.toPrecision(3)));
  if (ohms >= 1e6) return `${t(ohms / 1e6)}M`;
  if (ohms >= 1e3) return `${t(ohms / 1e3)}k`;
  return t(ohms);
}

/** "100n", "10u", "22p". */
export function faradsShort(farads: number): string {
  return formatFarads(farads).replace(' µF', 'u').replace(' nF', 'n').replace(' pF', 'p');
}

export const henriesShort = (henries: number): string =>
  formatHenries(henries).replace(' µH', 'u').replace(' mH', 'm').replace(' H', 'H');

/** An arrowhead with its tip at (x, y), pointing along (dx, dy). */
function arrowhead(x: number, y: number, dx: number, dy: number, len = 4, half = 2): Prim {
  const l = Math.hypot(dx, dy);
  const ux = dx / l;
  const uy = dy / l;
  const bx = x - ux * len;
  const by = y - uy * len;
  return {
    k: 'path',
    ink: 'fill',
    fill: true,
    d: new Pen()
      .M(x, y)
      .L(bx - uy * half, by + ux * half)
      .L(bx + uy * half, by - ux * half)
      .Z().d,
  };
}

/** A zigzag from (x1, y) to (x2, y). */
function zigzag(pen: Pen, x1: number, x2: number, y: number, amp = 4): Pen {
  pen.M(x1, y);
  const n = 6;
  for (let i = 0; i < n; i++) pen.L(x1 + ((x2 - x1) * (2 * i + 1)) / (2 * n), y + (i % 2 ? amp : -amp));
  return pen.L(x2, y);
}

function twoLegged(body: Prim[], value: string, pins: [number[], number[]] = [[0], [1]]): Sym {
  return {
    prims: [{ k: 'path', ink: 'sym', d: new Pen().line(0, 0, 10, 0).line(30, 0, 40, 0).d }, ...body],
    pins: [
      { pins: pins[0], x: 0, y: 0, dir: 2 },
      { pins: pins[1], x: 40, y: 0, dir: 0 },
    ],
    labels: 'side',
    turns: true,
    value,
  };
}

function resistor(value: string): Sym {
  return twoLegged([{ k: 'path', ink: 'sym', d: zigzag(new Pen(), 10, 30, 0).d }], value);
}

function capacitor(value: string, polar: boolean): Sym {
  const pen = new Pen().line(10, 0, 17, 0).line(17, -8, 17, 8).line(23, 0, 30, 0);
  if (polar) pen.M(25, -8).C(22, -4, 22, 4, 25, 8);
  else pen.line(23, -8, 23, 8);
  const body: Prim[] = [{ k: 'path', ink: 'sym', d: pen.d }];
  if (polar) body.push({ k: 'path', ink: 'sym', d: new Pen().line(10, -7, 14, -7).line(12, -9, 12, -5).d });
  return twoLegged(body, value);
}

function inductor(value: string): Sym {
  const pen = new Pen().M(10, 0);
  for (let x = 10; x < 30; x += 5) pen.C(x, -5, x + 5, -5, x + 5, 0);
  return twoLegged([{ k: 'path', ink: 'sym', d: pen.d }], value);
}

function crystal(value: string): Sym {
  const pen = new Pen().line(10, 0, 15, 0).line(15, -8, 15, 8).line(25, -8, 25, 8).line(25, 0, 30, 0);
  return twoLegged([{ k: 'path', ink: 'sym', d: pen.rect(17.5, -10, 5, 20).d }], value);
}

function loudspeaker(value: string): Sym {
  const pen = new Pen().line(10, 0, 15, 0).line(25, 0, 30, 0).M(15, -5).L(25, -5).L(25, 5).L(15, 5).Z();
  pen.M(15, -5).L(10, -13).L(30, -13).L(25, -5);
  return twoLegged([{ k: 'path', ink: 'sym', d: pen.d }], value);
}

/** An LED's light in the schematic: its own colour, darkened where it would be faint on paper. */
const LIGHT: Record<string, string> = {
  red: '#e2362a',
  green: '#2fa84f',
  yellow: '#d9a400',
  blue: '#2a62d8',
  white: '#9a948a',
};

function diode(value: string, light?: string): Sym {
  const body: Prim[] = [
    { k: 'path', ink: 'sym', d: new Pen().line(10, 0, 15, 0).line(25, -6, 25, 6).line(25, 0, 30, 0).d },
    { k: 'path', ink: 'fill', fill: true, d: new Pen().M(15, -6).L(15, 6).L(25, 0).Z().d },
  ];
  if (light) {
    for (const x of [17, 22]) {
      body.push({ k: 'path', ink: 'sym', color: light, d: new Pen().line(x, -8, x + 5, -13).d });
      body.push({ ...arrowhead(x + 6, -14, 1, -1, 3.5, 1.8), color: light } as Prim);
    }
  }
  return twoLegged(body, value);
}

function pot(value: string): Sym {
  const pen = zigzag(new Pen(), 10, 30, 0).line(0, 0, 10, 0).line(30, 0, 40, 0).line(20, -20, 20, -7);
  return {
    prims: [{ k: 'path', ink: 'sym', d: pen.d }, arrowhead(20, -5, 0, 1)],
    pins: [
      { pins: [0], x: 0, y: 0, dir: 2 },
      { pins: [1], x: 20, y: -20, dir: 3 },
      { pins: [2], x: 40, y: 0, dir: 0 },
    ],
    labels: 'side',
    turns: false,
    value,
  };
}

function transistor(def: TransistorDef): Sym {
  const { pnp } = def;
  const [emitter, base, collector] = ebc(def, [0, 1, 2]);
  const pen = new Pen().line(0, 0, 16, 0).line(16, -8, 16, 8).line(16, -4, 30, -12).line(30, -12, 30, -20);
  pen.line(16, 4, 30, 12).line(30, 12, 30, 20);
  const prims: Prim[] = [
    { k: 'path', ink: 'sym', d: pen.d },
    { k: 'circle', ink: 'sym', x: 24, y: 0, r: 14 },
  ];
  // The emitter's arrow: out of the base on an NPN, into it on a PNP (whose emitter is at the top).
  if (pnp) prims.push(arrowhead(19, -5.7, -14, 8));
  else prims.push(arrowhead(27, 10.3, 14, 8));
  return {
    prims,
    pins: pnp
      ? [
          { pins: [emitter], x: 30, y: -20, dir: 3 },
          { pins: [base], x: 0, y: 0, dir: 2 },
          { pins: [collector], x: 30, y: 20, dir: 1 },
        ]
      : [
          { pins: [emitter], x: 30, y: 20, dir: 1 },
          { pins: [base], x: 0, y: 0, dir: 2 },
          { pins: [collector], x: 30, y: -20, dir: 3 },
        ],
    labels: 'side',
    turns: false,
    value: def.id,
  };
}

/** A contact: the small open circle a switch's lever leaves from or lands on. */
const contact = (x: number, y: number): Prim => ({ k: 'circle', ink: 'sym', x, y, r: 1.8 });

function button(part: PartDoc): Sym {
  const [a, b] = buttonPairs(part.pins);
  const pen = new Pen().line(10, 0, 12.2, 0).line(27.8, 0, 30, 0).line(10, -7, 30, -7).line(20, -7, 20, -13);
  pen.line(16, -13, 24, -13);
  return twoLegged([{ k: 'path', ink: 'sym', d: pen.d }, contact(14, 0), contact(26, 0)], '', [[...a], [...b]]);
}

/** One changeover: common at (x, y) on the left, throws at the right, the lever on `up` or the other. */
function changeover(x: number, y: number, up: boolean): Prim[] {
  const pen = new Pen()
    .line(x, y, x + 12.2, y)
    .line(x + 29.8, y - 10, x + 40, y - 10)
    .line(x + 29.8, y + 10, x + 40, y + 10)
    .line(x + 15.5, y - 1, x + 27, up ? y - 9 : y + 9);
  return [{ k: 'path', ink: 'sym', d: pen.d }, contact(x + 14, y), contact(x + 28, y - 10), contact(x + 28, y + 10)];
}

function slide(part: PartDoc): Sym {
  // State 0 joins the middle leg to the first.
  return {
    prims: changeover(0, 0, ((part.state ?? 0) & 1) === 0),
    pins: [
      { pins: [1], x: 0, y: 0, dir: 2 },
      { pins: [0], x: 40, y: -10, dir: 0 },
      { pins: [2], x: 40, y: 10, dir: 0 },
    ],
    labels: 'side',
    turns: false,
    value: '',
  };
}

function pushSwitch(part: PartDoc): Sym {
  // Out (state 0): 2 joins 1 and 5 joins 6; pushed in: 2 joins 3 and 5 joins 4.
  const out = ((part.state ?? 0) & 1) === 0;
  return {
    prims: [
      ...changeover(0, 0, out),
      ...changeover(0, 40, out),
      { k: 'path', ink: 'sym', dash: true, d: new Pen().line(21, out ? -5 : 5, 21, out ? 35 : 45).d },
    ],
    pins: [
      { pins: [1], x: 0, y: 0, dir: 2 },
      { pins: [0], x: 40, y: -10, dir: 0 },
      { pins: [2], x: 40, y: 10, dir: 0 },
      { pins: [4], x: 0, y: 40, dir: 2 },
      { pins: [5], x: 40, y: 30, dir: 0 },
      { pins: [3], x: 40, y: 50, dir: 0 },
    ],
    labels: 'side',
    turns: false,
    value: '',
  };
}

function dipSwitch(part: PartDoc, positions: number): Sym {
  const prims: Prim[] = [];
  const pins: SymPin[] = [];
  const pen = new Pen().rect(10, -10, 40, PITCH * (positions - 1) + 20);
  for (let k = 0; k < positions; k++) {
    const y = PITCH * k;
    const on = ((part.state ?? 0) >> k) & 1;
    pen.line(0, y, 22.2, y).line(37.8, y, 60, y);
    pen.line(25.5, y - 1, on ? 36 : 35, on ? y - 2.5 : y - 8);
    prims.push(contact(24, y), contact(36, y));
    pins.push({ pins: [k], x: 0, y, dir: 2 }, { pins: [2 * positions - 1 - k], x: 60, y, dir: 0 });
  }
  prims.unshift({ k: 'path', ink: 'sym', d: pen.d });
  return {
    prims,
    pins,
    labels: 'chip',
    body: { x: 10, y: -10, w: 40, h: PITCH * (positions - 1) + 20 },
    turns: false,
    value: '',
  };
}

function network(value: string, pinsN: number): Sym {
  const n = pinsN - 1;
  const pen = new Pen().line(0, 0, 20 + PITCH * (n - 1), 0);
  const prims: Prim[] = [];
  const pins: SymPin[] = [{ pins: [0], x: 0, y: 0, dir: 2 }];
  for (let k = 0; k < n; k++) {
    const x = 20 + PITCH * k;
    pen.line(x, 0, x, 10);
    // A zigzag standing up: drawn across and turned by hand.
    pen.M(x, 10);
    for (let i = 0; i < 6; i++) pen.L(x + (i % 2 ? 4 : -4), 10 + (20 * (2 * i + 1)) / 12);
    pen.L(x, 30).L(x, 40);
    if (k < n - 1) prims.push({ k: 'circle', ink: 'fill', fill: true, x, y: 0, r: 1.6 });
    pins.push({ pins: [k + 1], x, y: 40, dir: 1 });
  }
  prims.unshift({ k: 'path', ink: 'sym', d: pen.d });
  return { prims, pins, labels: 'side', turns: false, value };
}

/** The + and − inside a DC source. */
const plusMinus = new Pen().line(-3, 14, 3, 14).line(0, 11, 0, 17).line(-3, 26, 3, 26);

function source(value: string, inside = plusMinus): Sym {
  const pen = new Pen().line(0, 0, 0, 8).line(0, 32, 0, 40);
  pen.d.push(...inside.d);
  return {
    prims: [
      { k: 'path', ink: 'sym', d: pen.d },
      { k: 'circle', ink: 'sym', x: 0, y: 20, r: 12 },
    ],
    pins: [
      { pins: [0], x: 0, y: 0, dir: 3 },
      { pins: [1], x: 0, y: 40, dir: 1 },
    ],
    labels: 'side',
    turns: false,
    value,
  };
}

/** A battery, + at the top: a long and a short plate for a cell, and twice that for a row of them. */
function battery(value: string, cells: number): Sym {
  const pen = new Pen().line(-10, 8, -5, 8).line(-7.5, 5.5, -7.5, 10.5);
  const plates = cells > 1 ? [12.5, 17.5, 22.5, 27.5] : [17.5, 22.5];
  plates.forEach((y, i) => (i % 2 ? pen.line(-4.5, y, 4.5, y) : pen.line(-10, y, 10, y)));
  pen.line(0, 0, 0, plates[0]).line(0, plates[plates.length - 1], 0, 40);
  if (cells > 1) pen.line(0, 17.5, 0, 22.5);
  return {
    prims: [{ k: 'path', ink: 'sym', d: pen.d }],
    pins: [
      { pins: [0], x: 0, y: 0, dir: 3 },
      { pins: [1], x: 0, y: 40, dir: 1 },
    ],
    labels: 'side',
    turns: false,
    value,
  };
}

// ---- boxes ----

interface BoxPin {
  pins: number[];
  name: string;
}

interface BoxSpec {
  left: BoxPin[];
  right: BoxPin[];
  top: BoxPin[];
  bottom: BoxPin[];
  /** Least width of the box, for what's drawn inside. */
  minW?: number;
  /** Names of side pins shown (gate chips show small ones over the lead instead). */
  names?: 'inside' | 'over' | 'none';
  /** Rows taken by each side's pins, when they don't run one after another (gate chips). */
  leftRows?: number[];
  rightRows?: number[];
  rows?: number;
  inner?: (w: number, h: number) => Prim[];
}

/** A box with leads out of its sides: two grid steps long, the box's top left at (20, 0). */
function box(spec: BoxSpec, value: string): Sym {
  const names = spec.names ?? 'inside';
  const sideW = (list: BoxPin[]): number => Math.max(0, ...list.map((p) => roomFor(p.name, SIZE.pin)));
  const leftRows = spec.leftRows ?? spec.left.map((_, i) => i);
  const rightRows = spec.rightRows ?? spec.right.map((_, i) => i);
  const rows = spec.rows ?? Math.max(spec.left.length, spec.right.length, 1);
  const across = Math.max(spec.top.length, spec.bottom.length);
  let w = Math.max(
    spec.minW ?? 0,
    names === 'inside' ? sideW(spec.left) + sideW(spec.right) + 16 : 0,
    PITCH * (across + 1),
    40,
  );
  w = Math.ceil(w / PITCH) * PITCH;
  const h = PITCH * (rows + 1);
  const X = 20;
  const pen = new Pen().rect(X, 0, w, h);
  const prims: Prim[] = [];
  const pins: SymPin[] = [];
  spec.left.forEach((p, i) => {
    const y = PITCH * (leftRows[i] + 1);
    pen.line(0, y, X, y);
    pins.push({ pins: p.pins, x: 0, y, dir: 2 });
    if (names === 'inside') prims.push(pinText(p.name, X + 3, y + 2.5, 'start'));
    if (names === 'over') prims.push(pinText(p.name, X + 2, y - 2, 'start'));
  });
  spec.right.forEach((p, i) => {
    const y = PITCH * (rightRows[i] + 1);
    pen.line(X + w, y, X + w + 20, y);
    pins.push({ pins: p.pins, x: X + w + 20, y, dir: 0 });
    if (names === 'inside') prims.push(pinText(p.name, X + w - 3, y + 2.5, 'end'));
    if (names === 'over') prims.push(pinText(p.name, X + w - 2, y - 2, 'end'));
  });
  // Top and bottom: supply pins, centred across the box.
  const acrossX = (n: number, i: number): number => X + w / 2 + PITCH * (i - (n - 1) / 2);
  spec.top.forEach((p, i) => {
    const x = Math.round(acrossX(spec.top.length, i) / G) * G;
    pen.line(x, -20, x, 0);
    pins.push({ pins: p.pins, x, y: -20, dir: 3 });
    prims.push(pinText(p.name, x, 9, 'middle'));
  });
  spec.bottom.forEach((p, i) => {
    const x = Math.round(acrossX(spec.bottom.length, i) / G) * G;
    pen.line(x, h, x, h + 20);
    pins.push({ pins: p.pins, x, y: h + 20, dir: 1 });
    prims.push(pinText(p.name, x, h - 4, 'middle'));
  });
  prims.unshift({ k: 'path', ink: 'sym', d: pen.d });
  if (spec.inner) prims.push(...spec.inner(w, h).map((p) => shift(p, X, 0)));
  return { prims, pins, labels: 'chip', body: { x: X, y: 0, w, h }, turns: false, value };
}

const pinText = (s: string, x: number, y: number, anchor: 'start' | 'middle' | 'end'): Prim => ({
  k: 'text',
  x,
  y,
  s,
  size: SIZE.pin,
  anchor,
  ink: 'pin',
});

function shift(p: Prim, dx: number, dy: number): Prim {
  if (p.k !== 'path') return { ...p, x: p.x + dx, y: p.y + dy };
  return {
    ...p,
    d: p.d.map((c) =>
      c[0] === 'Z' ? c : (c.map((v, i) => (i === 0 ? v : (v as number) + (i % 2 ? dx : dy))) as typeof c),
    ),
  };
}

/** Sorts runs of pins that count one name up ("4D 3D 2D 1D") into order, leaving the rest as they lie. */
function orderRuns(list: BoxPin[]): BoxPin[] {
  const stem = (n: string): { stem: string; num: number } | null => {
    const t = splitBars(n).text;
    const m = /^(\d+)([A-Z]+)$/.exec(t) ?? null;
    if (m) return { stem: m[2], num: Number(m[1]) };
    const m2 = /^([A-Z]+)(\d+)$/.exec(t);
    return m2 ? { stem: m2[1], num: Number(m2[2]) } : null;
  };
  const out: BoxPin[] = [];
  let i = 0;
  while (i < list.length) {
    const s = stem(list[i].name);
    let j = i + 1;
    while (j < list.length && s && stem(list[j].name)?.stem === s.stem) j++;
    const run = list.slice(i, j);
    if (s) run.sort((a, b) => stem(a.name)!.num - stem(b.name)!.num);
    out.push(...run);
    i = j;
  }
  return out;
}

/** Chips whose two-way pins face each other across the box rather than all sitting on the right. */
const SPLIT_BOTH_WAYS = new Set(['74LS245']);

function chip(def: PartDef & { kind: 'dip' }): Sym {
  const names = pinNames(def);
  const model = CHIP_MODELS[def.id];
  const gates = GATE_LAYOUTS[def.id];
  if (gates && model) return gateChip(def, gates, names, model.vcc, model.gnd);
  const n = def.pins;
  const vcc = model?.vcc;
  const gnd = model?.gnd;
  const left: BoxPin[] = [];
  const right: BoxPin[] = [];
  const top: BoxPin[] = [];
  const bottom: BoxPin[] = [];
  const isIn = (p: number): boolean => !!model?.inputs.includes(p);
  const isOut = (p: number): boolean => !!model?.outputs.includes(p);
  for (let p = 1; p <= n; p++) {
    const pin = { pins: [p - 1], name: names[p - 1] };
    const bare = splitBars(names[p - 1]).text;
    if (p === vcc || bare === 'VCC' || bare === 'VDD') top.push(pin);
    else if (p === gnd || bare === 'GND' || bare === 'VSS') bottom.push(pin);
    else if (isOut(p) && isIn(p) && SPLIT_BOTH_WAYS.has(def.id)) (p <= n / 2 ? left : right).push(pin);
    else if (isOut(p)) right.push(pin);
    else if (bare === 'NC') continue;
    else left.push(pin);
  }
  // Physical order down each side, as on the datasheet, with counted runs put in order.
  const rightSorted = [...right].sort((a, b) => physical(a.pins[0], n) - physical(b.pins[0], n));
  return box({ left: orderRuns(left), right: orderRuns(rightSorted), top, bottom }, def.id);
}

/** Where a DIP pin comes going down the left side then down the right (pin 1 top left). */
function physical(index: number, n: number): number {
  return index < n / 2 ? index : n - 1 - index + n / 2;
}

function gateChip(def: PartDef & { kind: 'dip' }, layout: GateLayout, names: string[], vcc: number, gnd: number): Sym {
  const left: BoxPin[] = [];
  const right: BoxPin[] = [];
  const leftRows: number[] = [];
  const rightRows: number[] = [];
  const glyphs: { inputs: number[]; enable?: number; out: number }[] = [];
  let row = 0;
  for (const g of layout.gates) {
    const first = row;
    const inputs: number[] = [];
    if (g.enable !== undefined) {
      left.push({ pins: [g.enable - 1], name: names[g.enable - 1] });
      leftRows.push(row++);
    }
    for (const p of g.inputs) {
      left.push({ pins: [p - 1], name: names[p - 1] });
      leftRows.push(row);
      inputs.push(row++);
    }
    const outRow = (inputs[0] + inputs[inputs.length - 1]) / 2;
    right.push({ pins: [g.output - 1], name: names[g.output - 1] });
    rightRows.push(outRow);
    glyphs.push({ inputs, enable: g.enable !== undefined ? first : undefined, out: outRow });
    row++;
  }
  // Pins that aren't a gate's, such as an LM741's two for trimming it.
  const drawn = new Set([vcc, gnd, ...layout.gates.flatMap((g) => [...g.inputs, g.output, g.enable ?? 0])]);
  const others = names.flatMap((name, i) => (drawn.has(i + 1) || name === 'NC' ? [] : [i]));
  for (const i of others) {
    left.push({ pins: [i], name: names[i] });
    leftRows.push(row++);
  }
  if (others.length) row++;
  const W = 100;
  return box(
    {
      left,
      right,
      leftRows,
      rightRows,
      rows: row - 1,
      top: [{ pins: [vcc - 1], name: names[vcc - 1] }],
      bottom: [{ pins: [gnd - 1], name: names[gnd - 1] }],
      minW: W,
      names: 'over',
      inner: (w) =>
        glyphs.flatMap((g) =>
          gateGlyph(
            layout.gate,
            !!layout.schmitt,
            g.inputs.map((r) => PITCH * (r + 1)),
            PITCH * (g.out + 1),
            g.enable !== undefined ? PITCH * (g.enable + 1) : undefined,
            w,
          ),
        ),
    },
    def.id,
  );
}

/** A gate drawn inside its chip's box: leads from the box's left edge to its inputs, and on to the right edge. */
function gateGlyph(
  kind: GateLayout['gate'],
  schmitt: boolean,
  ins: number[],
  out: number,
  enable: number | undefined,
  w: number,
): Prim[] {
  const cy = out;
  const span = ins[ins.length - 1] - ins[0];
  const h = Math.max(10, span / 2 + 6);
  const bx = w / 2 - 18;
  const pen = new Pen();
  const fillPen = new Pen();
  const prims: Prim[] = [];
  let tip: number;
  const triangle = kind === 'not' || kind === 'buffer';
  if (kind === 'amp') {
    // Its − input at the top and its + input below, each marked where it comes in.
    const th = span / 2 + 9;
    tip = bx + 34;
    pen
      .M(bx, cy - th)
      .L(bx, cy + th)
      .L(tip, cy)
      .Z();
    for (const y of ins) pen.line(0, y, bx, y).line(bx + 3, y, bx + 8, y);
    pen.line(bx + 5.5, ins[1] - 2.5, bx + 5.5, ins[1] + 2.5);
  } else if (triangle) {
    const th = 9;
    tip = bx + 22;
    pen
      .M(bx, cy - th)
      .L(bx, cy + th)
      .L(tip, cy)
      .Z();
    for (const y of ins) pen.line(0, y, bx, y);
    if (schmitt) {
      // The hysteresis mark: a small loop inside the triangle.
      pen
        .M(bx + 3, cy + 2)
        .L(bx + 8, cy + 2)
        .L(bx + 9, cy - 2)
        .L(bx + 12, cy - 2);
      pen
        .M(bx + 6, cy + 2)
        .L(bx + 7, cy - 2)
        .L(bx + 12, cy - 2);
    }
  } else if (kind === 'and' || kind === 'nand') {
    const a = 12;
    tip = bx + a + h;
    pen.M(bx, cy - h).L(bx + a, cy - h);
    pen.C(bx + a + KAPPA * h, cy - h, bx + a + h, cy - KAPPA * h, bx + a + h, cy);
    pen.C(bx + a + h, cy + KAPPA * h, bx + a + KAPPA * h, cy + h, bx + a, cy + h);
    pen.L(bx, cy + h).Z();
    for (const y of ins) pen.line(0, y, bx, y);
  } else {
    // OR, NOR, XOR: a curved back, two curved sides meeting at the tip.
    const len = h * 2 + 6;
    tip = bx + len;
    const back = (x: number, y: number): number => x + 0.3 * len * 0.75 * (1 - ((y - cy) / h) ** 2);
    pen.M(bx, cy - h);
    pen.C(bx + len * 0.5, cy - h, bx + len * 0.85, cy - h * 0.5, tip, cy);
    pen.C(bx + len * 0.85, cy + h * 0.5, bx + len * 0.5, cy + h, bx, cy + h);
    pen.C(bx + len * 0.3, cy + h * 0.5, bx + len * 0.3, cy - h * 0.5, bx, cy - h);
    for (const y of ins) pen.line(0, y, back(bx, y), y);
    if (kind === 'xor') {
      pen.M(bx - 5, cy + h).C(bx - 5 + len * 0.3, cy + h * 0.5, bx - 5 + len * 0.3, cy - h * 0.5, bx - 5, cy - h);
    }
  }
  const bubble = kind === 'nand' || kind === 'nor' || kind === 'not';
  if (bubble) prims.push({ k: 'circle', ink: 'sym', x: tip + 3, y: cy, r: 3 });
  const from = bubble ? tip + 6 : tip;
  if (out === cy) pen.line(from, cy, w, cy);
  if (enable !== undefined) {
    // An active-low enable: down onto the triangle's top edge, with a bubble where it lands.
    const ex = bx + 9;
    pen.line(0, enable, ex, enable).line(ex, enable, ex, cy - 13);
    prims.push({ k: 'circle', ink: 'sym', x: ex, y: cy - 10, r: 2.6 });
  }
  prims.unshift({ k: 'path', ink: 'sym', d: pen.d });
  if (fillPen.d.length) prims.push({ k: 'path', ink: 'fill', fill: true, d: fillPen.d });
  return prims;
}

function display(def: PartDef & { kind: 'display' }): Sym {
  const names = pinNames(def);
  const segs = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
  const left = segs.map((s) => ({ pins: [names.indexOf(s)], name: s }));
  const right = [{ pins: [2, 7], name: names[2] }];
  return box(
    {
      left,
      right,
      top: [],
      bottom: [],
      minW: 80,
      inner: (w, h) => {
        // A small "8." on the box.
        const x = w / 2 - 6;
        const y = h / 2 - 22;
        const pen = new Pen()
          .line(x + 2, y, x + 18, y)
          .line(x + 20, y + 2, x + 19, y + 20)
          .line(x + 19, y + 24, x + 18, y + 42)
          .line(x + 16, y + 44, x, y + 44)
          .line(x - 2, y + 42, x - 1, y + 24)
          .line(x - 1, y + 20, x, y + 2)
          .line(x + 1, y + 22, x + 17, y + 22);
        return [
          { k: 'path', ink: 'sym', d: pen.d },
          { k: 'circle', ink: 'fill', fill: true, x: x + 23, y: y + 44, r: 1.6 },
        ];
      },
    },
    def.common === 'cathode' ? '7-SEG CC' : '7-SEG CA',
  );
}

function bargraph(def: PartDef & { kind: 'bargraph' }): Sym {
  const n = def.segments;
  const left = Array.from({ length: n }, (_, s) => ({ pins: [s], name: '' }));
  const right = Array.from({ length: n }, (_, s) => ({ pins: [2 * n - 1 - s], name: '' }));
  return box(
    {
      left,
      right,
      top: [],
      bottom: [],
      minW: 60,
      names: 'none',
      inner: (w) =>
        left.flatMap((_, s) => {
          const y = PITCH * (s + 1);
          const c = w / 2;
          return [
            {
              k: 'path',
              ink: 'sym',
              d: new Pen()
                .line(0, y, c - 5, y)
                .line(c + 5, y - 5, c + 5, y + 5)
                .line(c + 5, y, w, y).d,
            },
            {
              k: 'path',
              ink: 'fill',
              fill: true,
              d: new Pen()
                .M(c - 5, y - 5)
                .L(c - 5, y + 5)
                .L(c + 5, y)
                .Z().d,
            },
          ] satisfies Prim[];
        }),
    },
    'BAR GRAPH',
  );
}

function nano(def: PartDef & { kind: 'nano' }): Sym {
  const names = pinNames(def);
  const at = (i: number): BoxPin => ({ pins: [i], name: names[i] });
  const all = names.map((_, i) => i);
  const top = ['VIN', '5V', '3V3'].map((n) => at(names.indexOf(n)));
  // The two GND pins are one, and so are the two RST pins.
  const bottom = [{ pins: [3, 28], name: 'GND' }];
  const digital = all.filter((i) => /^D\d/.test(names[i])).sort((a, b) => num(names[a]) - num(names[b]));
  const analog = all.filter((i) => /^(A\d|AREF)/.test(names[i]));
  const right = [...analog.map(at), { pins: [2, 27], name: 'RST' }];
  return box({ left: digital.map(at), right, top, bottom }, 'NANO');
}

/** An Uno: sockets joined on its board are one pin of its symbol. */
function uno(def: PartDef & { kind: 'uno' }): Sym {
  const names = pinNames(def);
  const all = names.map((_, i) => i);
  const at = (i: number): BoxPin => ({ pins: [i], name: names[i] });
  const joined = (name: string, ...sockets: string[]): BoxPin => ({
    pins: all.filter((i) => sockets.includes(names[i])),
    name,
  });
  const digital = all.filter((i) => /^D\d/.test(names[i])).sort((a, b) => num(names[a]) - num(names[b]));
  return box(
    {
      left: digital.map(at),
      right: [
        ...['A0', 'A1', 'A2', 'A3'].map((n) => at(names.indexOf(n))),
        joined('A4/SDA', 'A4', 'SDA'),
        joined('A5/SCL', 'A5', 'SCL'),
        ...['AREF', 'RESET', 'NC'].map((n) => at(names.indexOf(n))),
      ],
      top: [at(names.indexOf('VIN')), joined('5V', '5V', 'IOREF'), at(names.indexOf('3V3'))],
      bottom: [joined('GND', 'GND')],
    },
    'UNO',
  );
}

const num = (s: string): number => Number(/\d+/.exec(s)?.[0] ?? 0);

function lcd(def: PartDef & { kind: 'lcd' }): Sym {
  const names = pinNames(def);
  const at = (n: string): BoxPin => ({ pins: [names.indexOf(n)], name: n });
  return box(
    {
      left: ['RS', 'RW', 'E', 'V0'].map(at),
      right: ['D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'].map(at),
      top: ['VDD', 'A'].map(at),
      bottom: ['VSS', 'K'].map(at),
    },
    `LCD ${def.cols}x${def.rows}`,
  );
}

function pico(def: PartDef & { kind: 'pico' }): Sym {
  const names = pinNames(def);
  const at = (i: number): BoxPin => ({ pins: [i], name: names[i] });
  const all = names.map((_, i) => i);
  const gpio = all.filter((i) => /^GP\d/.test(names[i])).sort((a, b) => num(names[a]) - num(names[b]));
  const half = Math.ceil(gpio.length / 2);
  const grounds = all.filter((i) => names[i] === 'GND');
  return box(
    {
      left: gpio.slice(0, half).map(at),
      right: [...gpio.slice(half), ...['RUN', 'ADC_VREF', '3V3_EN'].map((n) => names.indexOf(n))].map(at),
      top: ['VBUS', 'VSYS', '3V3'].map((n) => at(names.indexOf(n))),
      bottom: [{ pins: grounds, name: 'GND' }],
    },
    'PICO',
  );
}

function esp32(def: PartDef & { kind: 'esp32' }): Sym {
  const names = pinNames(def);
  const at = (i: number): BoxPin => ({ pins: [i], name: names[i] });
  const all = names.map((_, i) => i);
  const gpio = all.filter((i) => /^P\d/.test(names[i])).sort((a, b) => num(names[a]) - num(names[b]));
  const half = Math.ceil(gpio.length / 2);
  // The ones its own memory is on go last, out of the way.
  const own = all.filter((i) => /^(SD\d|CMD|CLK)$/.test(names[i]));
  return box(
    {
      left: [...gpio.slice(0, half), ...own.slice(0, 3)].map(at),
      right: [...gpio.slice(half), names.indexOf('EN'), ...own.slice(3)].map(at),
      top: ['5V', '3V3'].map((n) => at(names.indexOf(n))),
      bottom: [{ pins: all.filter((i) => names[i] === 'GND'), name: 'GND' }],
    },
    'ESP32',
  );
}

function tft(def: PartDef & { kind: 'tft' }): Sym {
  const names = pinNames(def);
  const at = (n: string): BoxPin => ({ pins: [names.indexOf(n)], name: n });
  return box(
    { left: ['SCL', 'SDA', 'DC', 'CS', 'RES'].map(at), right: [], top: ['VCC', 'BL'].map(at), bottom: [at('GND')] },
    'TFT 160x128',
  );
}

function amp(def: PartDef & { kind: 'amp' }): Sym {
  const names = pinNames(def);
  const at = (n: string): BoxPin => ({ pins: [names.indexOf(n)], name: n });
  return box(
    { left: ['LRC', 'BCLK', 'DIN', 'GAIN', 'SD'].map(at), right: [], top: [at('VIN')], bottom: [at('GND')] },
    'I2S AMP',
  );
}

/** Any module: what powers it above and below, and the rest of its pins down the left in the order they're on it. */
function moduleBox(def: PartDef & { kind: 'module' }, part: PartDoc): Sym {
  const names = pinNames(def);
  const all = names.map((name, i): BoxPin => ({ pins: [i], name }));
  const plus = (n: string): boolean => /^(VCC|VIN|VDD|V\+|\+|5V|3V3|3Vo)$/i.test(n);
  const minus = (n: string): boolean => /^(GND|VSS|-|−)$/i.test(n);
  return box(
    {
      left: all.filter((p) => !plus(p.name) && !minus(p.name)),
      right: [],
      top: all.filter((p) => plus(p.name)),
      bottom: all.filter((p) => minus(p.name)),
    },
    // One that keeps time goes by how fast.
    def.speed?.unit === 'Hz' ? formatSpeed(speedOf(part), 'Hz') : def.title.toUpperCase(),
  );
}

function powerModule(): Sym {
  return box(
    {
      left: [],
      right: [],
      top: [
        { pins: [0], name: '+' },
        { pins: [2], name: '+' },
      ],
      bottom: [{ pins: [1, 3], name: '-' }],
      minW: 60,
    },
    'POWER',
  );
}

/** The symbol for a part on the desk, or null for one we don't know. */
export function partSymbol(part: PartDoc): Sym | null {
  const def = PARTS[part.def];
  if (!def) return null;
  switch (def.kind) {
    case 'resistor':
      return resistor(ohmsShort(part.value ?? 470));
    case 'capacitor':
      return capacitor(faradsShort(part.value ?? 1e-6), def.style === 'electrolytic');
    case 'inductor':
      return inductor(henriesShort(part.value ?? 10e-3));
    case 'led':
      return diode(def.color[0].toUpperCase() + def.color.slice(1), LIGHT[def.color]);
    case 'diode':
      return diode(def.id);
    case 'pot':
      return pot(ohmsShort(part.value ?? 1e6));
    case 'transistor':
      return transistor(def);
    case 'button':
      return button(part);
    case 'slide':
      return slide(part);
    case 'pushswitch':
      return pushSwitch(part);
    case 'dipswitch':
      return dipSwitch(part, def.positions);
    case 'network':
      return network(ohmsShort(part.value ?? 1000), def.pins);
    case 'dip':
      return chip(def);
    case 'display':
      return display(def);
    case 'bargraph':
      return bargraph(def);
    case 'nano':
      return nano(def);
    case 'uno':
      return uno(def);
    case 'lcd':
      return lcd(def);
    case 'pico':
      return pico(def);
    case 'esp32':
      return esp32(def);
    case 'tft':
      return tft(def);
    case 'amp':
      return amp(def);
    case 'module':
      if (def.id === 'speaker-8ohm') return loudspeaker('8 ohm');
      if (BATTERIES[def.id]) return battery(`${BATTERIES[def.id].volts}V`, BATTERIES[def.id].cells);
      return def.id === 'crystal' ? crystal(formatSpeed(speedOf(part), 'Hz')) : moduleBox(def, part);
    case 'power':
      return powerModule();
  }
}

/** A bench supply: a DC source, + at the top. */
export function supplySymbol(volts: number): Sym {
  return source(`${Number(volts.toFixed(2))}V`);
}

/** A signal generator: a source with its wave inside, OUT at the top. */
export function generatorSymbol(g: Pick<GeneratorDoc, 'wave' | 'hz' | 'volts' | 'speed'>): Sym {
  const { wave, hz, volts } = g;
  const inside = new Pen();
  if (isSound(wave)) {
    // A few plucks of a string.
    for (const [i, high] of [2, 6, 4, 7, 3, 5, 2].entries()) inside.line(3 * i - 9, 20 - high, 3 * i - 9, 20 + high);
    return source(`${WAVE_NAMES[wave].toLowerCase()}, ${formatVolts(volts)} p-p`, inside);
  }
  if (wave === 'sine') inside.M(-7, 20).C(-4.5, 11, -2.5, 11, 0, 20).C(2.5, 29, 4.5, 29, 7, 20);
  else if (wave === 'triangle') inside.M(-7, 20).L(-3.5, 15).L(3.5, 25).L(7, 20);
  else inside.M(-7, 20).L(-7, 15).L(0, 15).L(0, 25).L(7, 25).L(7, 20);
  return source(`${formatFrequency(hz)}, ${formatVolts(volts)} p-p`, inside);
}

export { primBox };
