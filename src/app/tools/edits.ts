// Changes the tools make to the circuit document, as plain functions of the document: adding,
// moving and deleting things, resizing rails, and the bench instruments' settings. The Tools class
// decides when; these decide what. Each is meant to run inside Store.update().

import {
  boardSpec,
  canTurn,
  isRailStrip,
  isUno,
  pieceOf,
  pieceType,
  quarterTurn,
  railStrip,
  railType,
  specOf,
  type BoardType,
} from '../../engine/breadboard';
import { boardOf } from '../../engine/boards';
import {
  allocId,
  type CircuitDoc,
  type DeskPoint,
  type GeneratorDoc,
  type HoleRef,
  type Id,
  type PartDoc,
  type ScopeDoc,
  type SupplyDoc,
} from '../../engine/circuit';
import { addUno, boardOfPart } from '../../engine/desk-boards';
import { clippedTo, clipTarget, pieceAcross, rejoinRails } from '../../engine/rails';
import { GENERATOR_USUAL, isRecorded, isSound, SOUND_USUAL, withinReach, type WaveShape } from '../../engine/generator';
import {
  channelChange,
  channelOf,
  channelsOf,
  chosenOf,
  DEFAULT_TRIGGER,
  usualFft,
  type ScopeChange,
  type ScopeChannel,
  type ScopeKey,
  type ScopeSet,
  type ScopeTrigger,
} from '../../engine/scope';
import { BLINK } from '../../engine/sim/nano';
import { PARTS } from '../../engine/parts';
import { SUPPLY_MAX_AMPS, SUPPLY_MAX_VOLTS, SUPPLY_MIN_AMPS } from '../../engine/supply';
import type { ItemRef } from '../scene-sync';
import type { DeskTile } from './desk';

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Puts a new board or bench instrument on the desk with its middle at `at`. Returns the instrument or Uno, to select. */
export function addDeskItem(
  doc: CircuitDoc,
  kind: DeskTile,
  at: { x: number; z: number },
  type: BoardType = kind === 'uno' ? 'uno' : 'bb830',
  turned?: true,
): ItemRef | null {
  if (kind === 'uno') {
    const { part } = addUno(doc, { type, x: at.x, z: at.z, ...(turned ? { turned } : {}) }, { state: BLINK });
    return { kind: 'part', id: part };
  }
  if (kind === 'board') {
    doc.boards.push({ id: allocId(doc, 'b'), type, x: at.x, z: at.z });
    return null;
  }
  if (kind === 'supply') {
    const id = allocId(doc, 's');
    (doc.supplies ??= []).push({ id, x: at.x, z: at.z, volts: 5, limit: 1 });
    return { kind, id };
  }
  if (kind === 'meter') {
    const id = allocId(doc, 'm');
    (doc.meters ??= []).push({ id, x: at.x, z: at.z, mode: 'dcv' });
    return { kind, id };
  }
  if (kind === 'generator') {
    const id = allocId(doc, 'g');
    (doc.generators ??= []).push({ id, x: at.x, z: at.z, ...GENERATOR_USUAL });
    return { kind, id };
  }
  const id = allocId(doc, 'o');
  const usual = { timebase: 0.1, voltsPerDiv: 2 };
  (doc.scopes ??= []).push({ id, x: at.x, z: at.z, ...(kind === 'scope4' ? { channels: 4 } : {}), ...usual });
  return { kind: 'scope', id };
}

/** A bench supply put down at `at` with its red lead into `red` and its black lead into `black`. Returns its id. */
export function addSupplyWithLeads(doc: CircuitDoc, at: { x: number; z: number }, red: HoleRef, black: HoleRef): Id {
  const id = allocId(doc, 's');
  (doc.supplies ??= []).push({ id, x: at.x, z: at.z, volts: 5, limit: 1 });
  doc.wires.push({ id: allocId(doc, 'w'), a: { board: id, hole: '+' }, b: red, color: 'red' });
  doc.wires.push({ id: allocId(doc, 'w'), a: { board: id, hole: '-' }, b: black, color: 'black' });
  return id;
}

/**
 * Moves a board's middle to `at`, with everything on it: rails clipped to it keep their places
 * against it, and wires running only between its pieces keep their bends. A rail clips to the board
 * it's pushed flush against and comes off one it's pulled away from; put back on the board it came
 * from, it goes exactly into its old place, and the board is whole again once both rails are.
 * Returns the board to select afterwards (the board a rail ended up on).
 */
export function moveBoard(doc: CircuitDoc, id: Id, at: { x: number; z: number }): Id {
  const b = doc.boards.find((x) => x.id === id);
  if (!b) return id;
  const dx = at.x - b.x;
  const dz = at.z - b.z;
  const moved = [b, ...clippedTo(doc, b.id)];
  b.x = at.x;
  b.z = at.z;
  for (const m of moved.slice(1)) {
    m.x = round2(m.x + dx);
    m.z = round2(m.z + dz);
  }
  const ids = new Set(moved.map((m) => m.id));
  for (const w of doc.wires) {
    if (w.points && ids.has(w.a.board) && ids.has(w.b.board))
      w.points = w.points.map((p) => ({ x: round1(p.x + dx), z: round1(p.z + dz) }));
  }
  if (!isRailStrip(b.type)) return id;
  const on = clipTarget(doc.boards, b);
  if (on) b.on = on;
  else delete b.on;
  const target = on ? doc.boards.find((x) => x.id === on) : undefined;
  const mine = pieceOf(b.type);
  if (
    target &&
    mine &&
    mine.piece !== 'core' &&
    target.type === `core-${mine.parent}` &&
    !target.turned === !b.turned &&
    Math.abs(b.x - target.x) < 3
  ) {
    b.x = target.x;
    b.z = round2(target.z + pieceAcross(target, mine.parent, mine.piece));
    rejoinRails(doc, target.id);
  }
  return on ?? b.id;
}

/**
 * Turns a board half way round about its own middle, with the rails clipped to it and everything plugged
 * in. Nothing changes holes, so nothing changes in the circuit: a hole is still a5 when it's at the
 * other end. Bends of wires that stay on the board, and notes' labels, go round with it. Turned twice, the document is
 * exactly what it was.
 */
export function turnBoard(doc: CircuitDoc, id: Id): void {
  const b = doc.boards.find((x) => x.id === id);
  if (!b || !canTurn(b.type)) return;
  const pieces = [b, ...clippedTo(doc, id)];
  const { x, z } = b;
  // To a millionth of a millimetre, so the sums' own rounding can't build up.
  const across = (c: number, v: number): number => Math.round((2 * c - v) * 1e6) / 1e6;
  for (const p of pieces) {
    if (p !== b) {
      p.x = across(x, p.x);
      p.z = across(z, p.z);
    }
    if (p.turned) delete p.turned;
    else if (canTurn(p.type)) p.turned = true;
  }
  const ids = new Set(pieces.map((p) => p.id));
  for (const w of doc.wires) {
    if (w.points && ids.has(w.a.board) && ids.has(w.b.board))
      w.points = w.points.map((p) => ({ x: across(x, p.x), z: across(z, p.z) }));
  }
  for (const n of doc.notes ?? []) if (n.off && ids.has(n.at.board)) n.off = [0 - n.off[0], 0 - n.off[1]];
}

/**
 * Turns a power rail on its own, or an Uno, a quarter about its own middle. Every wire stays in its hole; the bends of
 * those that stay on an Uno, and its notes' labels, go round with it.
 */
export function turnQuarter(doc: CircuitDoc, id: Id): void {
  const b = doc.boards.find((x) => x.id === id);
  const to = b && quarterTurn(b);
  if (!b || !to) return;
  delete b.on;
  delete b.turned;
  Object.assign(b, to);
  if (!isUno(b.type)) return;
  const { x, z } = b;
  const round = (p: DeskPoint): DeskPoint => ({ x: round1(x - (p.z - z)), z: round1(z + (p.x - x)) });
  for (const w of doc.wires) if (w.points && w.a.board === id && w.b.board === id) w.points = w.points.map(round);
  for (const n of doc.notes ?? []) if (n.off && n.at.board === id) n.off = [0 - n.off[1], n.off[0]];
}

/** Whether moving a board to `at` would change anything at all. */
export function boardWouldMove(doc: CircuitDoc, id: Id, at: { x: number; z: number }): boolean {
  const b = doc.boards.find((x) => x.id === id);
  if (!b) return false;
  return b.x !== at.x || b.z !== at.z || (isRailStrip(b.type) && clipTarget(doc.boards, b) !== b.on);
}

/** Removes one selected thing, and what goes with it: a board's parts, wires and rails; an instrument's leads. */
export function deleteItem(doc: CircuitDoc, sel: ItemRef): void {
  const offBench = (id: Id): void => {
    doc.wires = doc.wires.filter((w) => w.a.board !== id && w.b.board !== id);
    doc.probes = (doc.probes ?? []).filter((p) => p.at.board !== id);
    doc.notes = (doc.notes ?? []).filter((n) => n.at.board !== id);
  };
  switch (sel.kind) {
    case 'wire':
      doc.wires = doc.wires.filter((w) => w.id !== sel.id);
      return;
    case 'part': {
      const part = doc.parts.find((p) => p.id === sel.id);
      const board = part && boardOfPart(doc, part);
      if (board) return deleteItem(doc, { kind: 'board', id: board.id });
      doc.parts = doc.parts.filter((p) => p.id !== sel.id);
      return;
    }
    case 'supply':
      doc.supplies = (doc.supplies ?? []).filter((s) => s.id !== sel.id);
      return offBench(sel.id);
    case 'meter':
      doc.meters = (doc.meters ?? []).filter((m) => m.id !== sel.id);
      return offBench(sel.id);
    case 'scope':
      doc.scopes = (doc.scopes ?? []).filter((s) => s.id !== sel.id);
      return offBench(sel.id);
    case 'generator':
      doc.generators = (doc.generators ?? []).filter((g) => g.id !== sel.id);
      return offBench(sel.id);
    case 'board': {
      const gone = new Set([sel.id, ...clippedTo(doc, sel.id).map((b) => b.id)]);
      doc.boards = doc.boards.filter((b) => !gone.has(b.id));
      doc.parts = doc.parts.filter((p) => p.pins.every((r) => !gone.has(r.board)));
      doc.wires = doc.wires.filter((w) => !gone.has(w.a.board) && !gone.has(w.b.board));
      doc.probes = (doc.probes ?? []).filter((p) => !gone.has(p.at.board));
      doc.notes = (doc.notes ?? []).filter((n) => !gone.has(n.at.board));
    }
  }
}

/** Whether any part leg or wire end on board `id` would have no hole on a board of `type`. */
function holesInUse(doc: CircuitDoc, id: Id, type: BoardType): boolean {
  const spec = boardSpec(type);
  const refs = [...doc.parts.flatMap((p) => p.pins), ...doc.wires.flatMap((w) => [w.a, w.b])];
  return refs.some((r) => r.board === id && !spec.hole(r.hole));
}

/** A rail resized: its new type and middle, or why it can't be. Null if nothing would change. */
export type RailResize = { type: BoardType; x: number; z: number } | { error: string } | null;

/** A rail on its own cut to `holes` holes a row, or lengthened, with hole 1 staying where it is. */
export function railHolesResize(doc: CircuitDoc, id: Id, holes: number): RailResize {
  const b = doc.boards.find((x) => x.id === id);
  const strip = b && railStrip(b.type);
  if (!b || !strip || holes === strip.holes) return null;
  const type = railType(strip.vertical, holes);
  if (!railStrip(type)) return null;
  if (holesInUse(doc, id, type)) return { error: 'Those holes are in use' };
  const now = boardSpec(b.type);
  const next = boardSpec(type);
  const shift = ((next.vertical ? next.width : next.length) - (strip.vertical ? now.width : now.length)) / 2;
  return {
    type,
    x: round1(b.x + (strip.vertical ? 0 : shift)),
    z: round1(b.z + (strip.vertical ? shift : 0)),
  };
}

/** A rail on its own made a BB830's or a BB400's, with hole 1 staying where it is. */
export function railSizeResize(doc: CircuitDoc, id: Id, parent: 'bb830' | 'bb400'): RailResize {
  const b = doc.boards.find((x) => x.id === id);
  const piece = b && pieceOf(b.type);
  if (!b || !piece || piece.piece === 'core' || piece.parent === parent) return null;
  const type = pieceType(parent, piece.piece);
  if (holesInUse(doc, id, type)) return { error: 'Those holes are in use' };
  const first = `${piece.piece === 'top' ? 'T' : 'B'}+1`;
  const was = specOf(b).hole(first)!;
  const now = specOf({ type, turned: b.turned }).hole(first)!;
  return { type, x: round2(b.x + was.x - now.x), z: round2(b.z + was.z - now.z) };
}

/** Applies a rail resize; a rail that changes size comes off its board, then clips to whatever it's flush against. */
export function applyRailResize(
  doc: CircuitDoc,
  id: Id,
  to: { type: BoardType; x: number; z: number },
  reclip: boolean,
): void {
  const d = doc.boards.find((o) => o.id === id);
  if (!d) return;
  Object.assign(d, to);
  if (!reclip) return;
  delete d.on;
  const on = clipTarget(doc.boards, d);
  if (on) d.on = on;
}

/** A bench supply's voltage and current limit, kept to what it can do and rounded to its knobs' steps. */
export function setSupplySettings(s: SupplyDoc, change: Partial<Pick<SupplyDoc, 'volts' | 'limit' | 'off'>>): void {
  if (change.off !== undefined) {
    if (change.off) s.off = true;
    else delete s.off;
  }
  if (change.volts !== undefined)
    s.volts = Math.round(Math.max(0, Math.min(SUPPLY_MAX_VOLTS, change.volts)) * 100) / 100;
  if (change.limit !== undefined)
    s.limit = Math.round(Math.max(SUPPLY_MIN_AMPS, Math.min(SUPPLY_MAX_AMPS, change.limit)) * 1000) / 1000;
}

export type GeneratorChange = Partial<Omit<GeneratorDoc, 'id' | 'x' | 'z'>>;

/** Changes a signal generator's settings, kept to what it can do. */
export function setGeneratorSettings(g: GeneratorDoc, change: GeneratorChange): void {
  const now = withinReach({ ...g, ...change });
  Object.assign(g, now);
  if (!g.off) delete g.off;
  // At its own speed there's none to keep, and the one from before would stay.
  if (!now.speed) delete g.speed;
}

/**
 * Has it put out another wave. What nobody has set goes with it: 5 V for a chip to take is far too much of a guitar,
 * and what a guitar gives is no wave for a chip.
 */
export function generatorWave(g: Pick<GeneratorDoc, 'volts' | 'offset'>, wave: WaveShape): GeneratorChange {
  const [usual, other] = isSound(wave) ? [SOUND_USUAL, GENERATOR_USUAL] : [GENERATOR_USUAL, SOUND_USUAL];
  const untouched = g.volts === other.volts && g.offset === other.offset;
  return { wave, ...(untouched ? { volts: usual.volts, offset: usual.offset } : {}) };
}

/** Plugs a microcontroller's USB cable in, or pulls it out. */
export function plugUsb(part: PartDoc, on: boolean): void {
  if (on) delete part.unplugged;
  else part.unplugged = true;
}

/** Puts an adapter of so many volts in an Uno's barrel jack; 0 takes out what's there. */
export function plugJack(part: PartDoc, volts: number): void {
  const jack = boardOf(PARTS[part.def])?.jack;
  if (jack && volts) part.jack = Math.min(jack.max, Math.max(jack.min, volts));
  else delete part.jack;
}

type GeneratorKnob = 'hz' | 'volts' | 'offset' | 'speed';
/** What one of its knobs sets: the first how fast a wave goes round, or how fast a sound is played. */
export const generatorSets = (
  g: Pick<GeneratorDoc, 'wave'> | undefined,
  knob: 'hz' | 'volts' | 'offset',
): GeneratorKnob => (knob === 'hz' && g && isRecorded(g.wave) ? 'speed' : knob);

/** What a signal generator's knob comes to, turned from `was` by a drag of `pixels`: its frequency tenfold every 120, and its speed twice. */
export function generatorDragged(knob: GeneratorKnob, was: number, pixels: number): number {
  if (knob === 'hz') return Number((was * 10 ** (pixels / 120)).toPrecision(3));
  return Math.round((knob === 'speed' ? was * 2 ** (pixels / 120) : was + pixels * 0.05) * 20) / 20;
}
/** And by a notch of the wheel: 0.1 V, or one in the second digit of its frequency (coarse: in the first, or 1 V). */
export function generatorNotched(knob: GeneratorKnob, was: number, by: number, coarse: boolean): number {
  if (knob === 'speed') return was + by * (coarse ? 0.25 : 0.05);
  if (knob !== 'hz') return was + by * (coarse ? 1 : 0.1);
  // Down from 1000 goes to 990, as up from 990 goes to 1000.
  const digit = 10 ** Math.floor(Math.log10(by < 0 ? was * 0.9999 : was) + 1e-9);
  return was + by * digit * (coarse ? 1 : 0.1);
}

const next = <T>(list: readonly T[], now: T): T => list[(list.indexOf(now) + 1) % list.length];

/**
 * What pressing one of a scope's keys changes: each goes to the other of its two settings, or on to the next channel.
 * `level` is where its trigger's level is now, for the key that holds it there.
 */
export function scopeKeyChange(s: ScopeSet, key: ScopeKey, level = 0): ScopeChange {
  const { trigger = DEFAULT_TRIGGER, fft } = s;
  switch (key) {
    case 'channel1':
    case 'channel2':
    case 'channel3':
    case 'channel4': {
      const name = `CH${key[7]}` as ScopeChannel;
      const { on } = channelOf(s, name);
      // Where one pair of knobs turns them all, a channel that's on is picked first, and only then turned off.
      if (s.channels !== 4 || (on && chosenOf(s) === name)) return channelChange(name, { on: !on });
      return { ...channelChange(name, { on: true }), chosen: name === 'CH1' ? undefined : name };
    }
    case 'coupling1':
    case 'coupling2':
    case 'coupling3':
    case 'coupling4': {
      const name = `CH${key[8]}` as ScopeChannel;
      return channelChange(name, { ac: !channelOf(s, name).ac });
    }
    case 'flip1':
    case 'flip2':
    case 'flip3':
    case 'flip4': {
      const name = `CH${key[4]}` as ScopeChannel;
      return channelChange(name, { flipped: !channelOf(s, name).flipped });
    }
    case 'source':
      return { trigger: { source: next(channelsOf(s), trigger.source) } };
    case 'slope':
      return { trigger: { edge: trigger.edge === 'rise' ? 'fall' : 'rise' } };
    case 'mode':
      return { trigger: { mode: trigger.mode === 'normal' ? 'auto' : 'normal' } };
    case 'modeAuto':
      return { trigger: { mode: 'auto' } };
    case 'modeNormal':
      return { trigger: { mode: 'normal' } };
    case 'hold':
      return { trigger: { level: trigger.level === undefined ? Math.round(level * 1000) / 1000 : undefined } };
    case 'fft':
      return { fft: fft ? undefined : usualFft(s) };
    case 'fftSource':
      return { fft: { source: next(channelsOf(s), fft?.source ?? usualFft(s).source) } };
    case 'fftAxis':
      return { fft: { log: !fft?.log } };
    case 'fftScale':
      return { fft: { volts: !fft?.volts } };
  }
}

/** Changes a scope's settings. Defaults aren't saved: a channel on, DC, the right way up, its 0 V line in the middle. */
export function setScopeSettings(s: ScopeDoc, change: ScopeChange): void {
  const { trigger, fft, ...rest } = change;
  const { source } = s.trigger ?? DEFAULT_TRIGGER;
  const was = channelOf(s, source).flipped;
  Object.assign(s, rest);
  // The level is as the screen has it: turned over with its channel, it stays on the same spot of the wave.
  if (s.trigger?.level && channelOf(s, source).flipped !== was) s.trigger = { ...s.trigger, level: -s.trigger.level };
  const saved = s as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(rest))
    if (v === undefined || v === false || (k.startsWith('offset') && v === 0)) delete saved[k];
  if (trigger) {
    const t: ScopeTrigger = { ...(s.trigger ?? DEFAULT_TRIGGER), ...trigger };
    if ('level' in trigger && trigger.level === undefined) delete t.level;
    s.trigger = t;
  }
  if (fft) {
    const { log, volts, ...now } = { ...(s.fft ?? usualFft(s)), ...fft };
    s.fft = { ...now, ...(log ? { log } : {}), ...(volts ? { volts } : {}) };
  } else if ('fft' in change) delete s.fft;
}
