// Notes on the board: short labels pinned to holes ("Clock", "A register", "Press to reset"), drawn
// over the 3D view as HTML so they stay sharp and readable however the view turns. N on a hole, or the
// Note button in the bar, starts one; it's typed straight into the label (Enter to finish, Esc to leave
// it as it was). Each note is a dot in its hole and a label: the label sits just above the dot, or
// wherever it's dragged to on the desk, with a faint line back. Dragging the dot pins it to another
// hole. Clicking a label types into it again, and its × deletes it. Labels don't cover each other: one
// that would is nudged clear. Shift+N hides or shows them all. Where a circuit is only played
// (src/play) they're read only. A note joins the circuit only once it has text, so each change is one step to undo.

import './notes.css';
import * as THREE from 'three';
import { allocId, NOTE_MAX, NOTE_REACH, sameHole, type HoleRef, type Id, type NoteDoc } from '../engine/circuit';
import type { SceneSync } from '../app/scene-sync';
import type { Store } from '../app/store';
import type { View } from '../view/view';

const HIDDEN_KEY = 'breadboard-sim/notes-hidden';
/** A press that moves less than this (px) is a click: it types into the note rather than moving it. */
const DRAG_START = 4;
/** From the dot up to the bottom of a label that's in its usual place (px). */
const GAP = 14;
/** A label dragged this close (px) to its usual place goes back to it. */
const HOME_SNAP = 14;
/** Room kept between two labels (px), and between a label and the edge where it's only read. */
const APART = 4;
const EDGE = 6;
const SVG = 'http://www.w3.org/2000/svg';

type Off = [number, number] | undefined;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Shown {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  dot: HTMLDivElement;
  line: SVGLineElement;
  /** The label's size, measured again when its text changes (0: not yet). */
  w: number;
  h: number;
  /** Where the dot and label were last put on the screen. */
  at: [number, number] | null;
  box: Box | null;
  /** What was last written, so a still view writes nothing. */
  key: string;
}

/** Typed into as plain text (no pasted formatting), where the browser can. */
function editable(el: HTMLElement, on: boolean): void {
  if (!on) {
    el.contentEditable = 'false';
    return;
  }
  try {
    el.contentEditable = 'plaintext-only';
  } catch {
    el.contentEditable = 'true';
  }
}

/** Hidden or not, kept for next time where the browser lets it (the phone's desk has no storage). */
function remembered(): string | null {
  try {
    return localStorage.getItem(HIDDEN_KEY);
  } catch {
    return null;
  }
}
function remember(v: string): void {
  try {
    localStorage.setItem(HIDDEN_KEY, v);
  } catch {
    // Not kept: fine.
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const overlaps = (a: Box, b: Box): boolean =>
  a.x < b.x + b.w + APART && b.x < a.x + a.w + APART && a.y < b.y + b.h + APART && b.y < a.y + a.h + APART;

/**
 * A label moved out of the way of the ones already put down: up if it sits above its dot, down if
 * below, so it never ends up over its own hole.
 */
function clear(r: Box, dotY: number, laid: readonly Box[]): Box {
  const out = { ...r };
  const up = out.y + out.h / 2 <= dotY;
  for (let i = 0; i < 12; i++) {
    const o = laid.find((b) => overlaps(out, b));
    if (!o) break;
    out.y = up ? o.y - out.h - APART : o.y + o.h + APART;
  }
  return out;
}

/**
 * As `clear`, and wholly in view while its dot is: `room` is how wide and high that is. A label with no room left on
 * its own side of the others goes to the other side of them.
 */
export function settle(
  r: Box,
  dot: readonly [number, number],
  room: { w: number; h: number },
  laid: readonly Box[],
): Box {
  if (dot[0] < 0 || dot[1] < 0 || dot[0] > room.w || dot[1] > room.h) return clear(r, dot[1], laid);
  const hold = (b: Box): Box => ({
    ...b,
    x: clamp(b.x, EDGE, Math.max(EDGE, room.w - b.w - EDGE)),
    y: clamp(b.y, EDGE, Math.max(EDGE, room.h - b.h - EDGE)),
  });
  const fits = (b: Box): boolean => hold(b).y === b.y && !laid.some((o) => overlaps(b, o));
  const start = hold(r);
  const at = clear(start, dot[1], laid);
  if (fits(at)) return at;
  const down = start.y + start.h / 2 <= dot[1];
  const other = clear(start, down ? -Infinity : Infinity, laid);
  return hold(fits(other) ? other : at);
}

export class NoteLayer {
  private readonly box: HTMLDivElement;
  private readonly lines: SVGSVGElement;
  private readonly sizes = new ResizeObserver((all) => {
    for (const e of all)
      for (const s of this.shown.values())
        if (s.el === e.target) {
          s.w = 0;
          s.key = '';
        }
  });
  private readonly shown = new Map<Id, Shown>();
  /** The note being typed into: one in the circuit, or a new one (id '') not in it yet. */
  private editing: { id: Id; at: HoleRef; was: string } | null = null;
  /** A note being dragged: its label to another spot, or its dot to another hole. */
  private moving: { id: Id; at: HoleRef; off: Off } | null = null;
  private hidden: boolean;
  private readOnly = false;
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  /** Something to say in passing ("Notes hidden"). */
  toast: (text: string) => void = () => {};
  /** Hidden or shown: the bar's eye follows. */
  onHiddenChange: () => void = () => {};

  constructor(
    parent: HTMLElement,
    private readonly view: View,
    private readonly store: Store,
    private readonly sync: SceneSync,
  ) {
    this.box = document.createElement('div');
    this.box.className = 'notes';
    this.box.setAttribute('aria-label', 'Notes');
    this.lines = document.createElementNS(SVG, 'svg');
    this.lines.setAttribute('class', 'note-lines');
    this.lines.setAttribute('aria-hidden', 'true');
    this.box.append(this.lines);
    parent.append(this.box);
    this.hidden = remembered() === '1';
    this.box.classList.toggle('off', this.hidden);
    store.subscribe(() => this.redraw());
    this.redraw();
    requestAnimationFrame(this.frame);
  }

  /**
   * From here on they're only read: shown, all of each in view, but not typed into, moved or deleted (a circuit that's
   * played, see Tools.visit).
   */
  visit(): void {
    this.readOnly = true;
    this.box.classList.add('read');
    this.setHidden(false, false);
    // Any that are there already are made again, with nothing on them to press.
    for (const id of [...this.shown.keys()]) this.drop(id);
    this.redraw();
  }

  get count(): number {
    return this.store.doc.notes?.length ?? 0;
  }

  get isHidden(): boolean {
    return this.hidden;
  }

  /** Shift+N, the bar's eye, or the player's Notes button. */
  setHidden(on: boolean, say = true): void {
    if (on === this.hidden) return;
    this.hidden = on;
    this.box.classList.toggle('off', on);
    if (!this.readOnly) remember(on ? '1' : '0');
    this.onHiddenChange();
    if (say && this.count) this.toast(on ? 'Notes hidden. Shift N shows them' : 'Notes shown');
  }

  toggle(): void {
    if (!this.count && !this.editing)
      return this.toast(this.readOnly ? 'This circuit has no notes' : 'No notes yet. N on a hole adds one');
    this.setHidden(!this.hidden);
  }

  /** Goes to one of them, by its place in the list of them (src/play/about.ts). */
  show(i: number): void {
    const note = this.store.doc.notes?.[i];
    const at = note && this.sync.holeWorld(note.at);
    if (!at) return;
    this.setHidden(false, false);
    this.view.centreOn(at);
  }

  /** Opens a new note on a hole to type into. */
  start(at: HoleRef): void {
    if (this.readOnly) return;
    this.finish();
    this.setHidden(false, false);
    this.editing = { id: '', at, was: '' };
    this.redraw();
    this.focus('');
  }

  // ---------- drawing ----------

  private notes(): NoteDoc[] {
    const list = [...(this.store.doc.notes ?? [])];
    const e = this.editing;
    if (e && !e.id) list.push({ id: '', at: e.at, text: '' });
    return list;
  }

  /** The labels, one per note (and the new one being typed), made or dropped to match the circuit. */
  private redraw(): void {
    const e = this.editing;
    if (e?.id && !this.store.doc.notes?.some((n) => n.id === e.id)) this.editing = null; // undone meanwhile
    const list = this.notes();
    const keep = new Set(list.map((n) => n.id));
    for (const id of [...this.shown.keys()]) if (!keep.has(id)) this.drop(id);
    for (const n of list) {
      const s = this.shown.get(n.id) ?? this.make(n.id);
      const typing = this.editing?.id === n.id;
      s.el.classList.toggle('editing', typing);
      if (typing !== s.text.isContentEditable) editable(s.text, typing);
      // Text typed so far stays put while it's being typed.
      if (!typing && s.text.textContent !== n.text) s.text.textContent = n.text;
      s.el.setAttribute('aria-label', n.text ? `Note: ${n.text}` : 'New note');
      s.w = 0;
    }
    this.place();
  }

  private drop(id: Id): void {
    const s = this.shown.get(id)!;
    this.sizes.unobserve(s.el);
    s.el.remove();
    s.dot.remove();
    s.line.remove();
    this.shown.delete(id);
  }

  private make(id: Id): Shown {
    const el = document.createElement('div');
    el.className = 'note';
    const text = document.createElement('span');
    text.className = 'note-t';
    text.spellcheck = false;
    const x = document.createElement('button');
    x.className = 'note-x';
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', 'Delete note');
    x.dataset.tip = 'Delete note';
    el.append(text, x);
    const dot = document.createElement('div');
    dot.className = 'note-dot';
    if (!this.readOnly) dot.dataset.tip = 'Drag to pin it to another hole';
    const line = document.createElementNS(SVG, 'line');
    this.lines.append(line);
    this.box.append(dot, el);
    const s: Shown = { el, text, dot, line, w: 0, h: 0, at: null, box: null, key: '' };
    this.shown.set(id, s);
    // Measured again whenever its size changes (its × showing or going), so the line meets its edge.
    this.sizes.observe(el);
    if (!this.readOnly) this.wire(id, s, x);
    return s;
  }

  private readonly frame = (): void => {
    requestAnimationFrame(this.frame);
    if (!this.hidden && this.shown.size) this.place();
  };

  /** A point on the desk, on the screen (px, from the layer's corner), or null behind the camera. */
  private screen(world: THREE.Vector3, canvas: DOMRect, stage: DOMRect): [number, number] | null {
    this.v.copy(world).project(this.view.camera);
    if (this.v.z > 1) return null;
    return [
      canvas.left - stage.left + ((this.v.x + 1) / 2) * canvas.width,
      canvas.top - stage.top + ((1 - this.v.y) / 2) * canvas.height,
    ];
  }

  /** Each dot in its hole and each label in its place, as the view is now, none covering another. */
  private place(): void {
    const canvas = this.view.renderer.domElement.getBoundingClientRect();
    const stage = this.box.getBoundingClientRect();
    // What a panel or the dock lies over isn't in view.
    const room = this.readOnly && {
      w: stage.width - this.view.coveredRight(),
      h: stage.height - this.view.coveredBottom(),
    };
    const laid: Box[] = [];
    // The label being dragged goes down first: the others make room round it.
    const list = this.notes();
    const held = list.findIndex((n) => n.id === this.moving?.id);
    if (held > 0) list.unshift(...list.splice(held, 1));
    for (const n of list) {
      const s = this.shown.get(n.id);
      if (!s) continue;
      const m = this.moving?.id === n.id ? this.moving : null;
      const hole = this.sync.holeWorld(m?.at ?? n.at);
      const dot = hole ? this.screen(hole, canvas, stage) : null;
      if (!hole || !dot) {
        if (s.key !== 'none') {
          s.key = 'none';
          s.el.hidden = s.dot.hidden = true;
          s.line.setAttribute('visibility', 'hidden');
        }
        s.at = s.box = null;
        continue;
      }
      if (!s.w) {
        s.el.hidden = false;
        s.w = s.el.offsetWidth;
        s.h = s.el.offsetHeight;
      }
      const off = m ? m.off : n.off;
      const spot = off ? this.screen(this.w.set(hole.x + off[0], hole.y, hole.z + off[1]), canvas, stage) : null;
      const [cx, cy] = spot ?? [dot[0], dot[1] - GAP - s.h / 2];
      let r: Box = { x: cx - s.w / 2, y: cy - s.h / 2, w: s.w, h: s.h };
      if (room) r = settle(r, dot, room, laid);
      else if (!m) r = clear(r, dot[1], laid);
      laid.push(r);
      s.at = dot;
      s.box = r;
      // The line runs from the dot to the nearest edge of the label.
      const ex = clamp(dot[0], r.x, r.x + r.w);
      const ey = clamp(dot[1], r.y, r.y + r.h);
      const key = [dot[0], dot[1], r.x, r.y, ex, ey].map((v) => v.toFixed(1)).join(',');
      if (key === s.key) continue;
      s.key = key;
      s.el.hidden = s.dot.hidden = false;
      s.el.style.transform = `translate(${r.x.toFixed(1)}px, ${r.y.toFixed(1)}px)`;
      s.dot.style.transform = `translate(${dot[0].toFixed(1)}px, ${dot[1].toFixed(1)}px)`;
      s.line.setAttribute('x1', dot[0].toFixed(1));
      s.line.setAttribute('y1', dot[1].toFixed(1));
      s.line.setAttribute('x2', ex.toFixed(1));
      s.line.setAttribute('y2', ey.toFixed(1));
      s.line.setAttribute('visibility', Math.hypot(ex - dot[0], ey - dot[1]) < 2 ? 'hidden' : 'visible');
    }
  }

  // ---------- typing, moving, deleting ----------

  private wire(id: Id, s: Shown, x: HTMLButtonElement): void {
    x.addEventListener('pointerdown', (e) => e.stopPropagation());
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      this.remove(id);
    });
    s.text.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.finish();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.cancel();
      }
    });
    // The longest a note can be: what's typed or pasted past it is cut off.
    s.text.addEventListener('input', () => {
      const t = s.text.textContent ?? '';
      if (t.length > NOTE_MAX) {
        s.text.textContent = t.slice(0, NOTE_MAX);
        this.caretToEnd(s.text);
      }
      s.w = 0;
      this.place();
    });
    s.text.addEventListener('blur', () => {
      // Clicking its × also blurs it: that click deletes it instead.
      window.setTimeout(() => this.editing?.id === id && this.finish(), 120);
    });
    // The label: dragged to another spot (back near its hole, it goes home), or clicked to type into.
    this.drag(s.el, id, (ev, grab) => {
      const note = this.find(id);
      const hole = note && this.sync.holeWorld(note.at);
      if (!note || !hole || !s.at) return;
      const cx = ev.clientX - grab[0];
      const cy = ev.clientY - grab[1];
      const stage = this.box.getBoundingClientRect();
      const home = Math.hypot(cx - stage.left - s.at[0], cy - stage.top - (s.at[1] - GAP - s.h / 2)) < HOME_SNAP;
      const p = home ? null : this.deskPoint(cx, cy, hole.y);
      const off: Off = p
        ? [
            Math.round(clamp(p.x - hole.x, -NOTE_REACH, NOTE_REACH) * 10) / 10,
            Math.round(clamp(p.z - hole.z, -NOTE_REACH, NOTE_REACH) * 10) / 10,
          ]
        : undefined;
      if (!home && !p) return;
      this.moving = { id, at: note.at, off };
    });
    // The dot: dragged to another hole. A label moved off its hole stays where it is on the desk.
    this.drag(s.dot, id, (ev) => {
      const note = this.find(id);
      const hit = this.holeAt(ev.clientX, ev.clientY);
      const from = note && this.sync.holeWorld(note.at);
      const to = hit && this.sync.holeWorld(hit);
      if (!note || !hit || !from || !to) return;
      const off: Off = note.off
        ? [Math.round((from.x + note.off[0] - to.x) * 10) / 10, Math.round((from.z + note.off[1] - to.z) * 10) / 10]
        : undefined;
      this.moving = { id, at: hit, off: off && off.every((v) => Math.abs(v) <= NOTE_REACH) ? off : undefined };
    });
  }

  private find(id: Id): NoteDoc | undefined {
    return this.store.doc.notes?.find((n) => n.id === id);
  }

  /**
   * A press on the label or the dot: past a few pixels it's a drag (`move` says where to, in
   * `this.moving`), and letting go keeps it as one step to undo; a label pressed without moving is
   * typed into.
   */
  private drag(el: HTMLElement, id: Id, move: (e: PointerEvent, grab: [number, number]) => void): void {
    el.addEventListener('pointerdown', (e) => {
      if (this.editing?.id === id || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX;
      const y0 = e.clientY;
      // Where on the label it was taken hold of, from its middle.
      const r = el.getBoundingClientRect();
      const grab: [number, number] = [x0 - (r.left + r.width / 2), y0 - (r.top + r.height / 2)];
      let dragged = false;
      el.setPointerCapture(e.pointerId);
      const onMove = (ev: PointerEvent): void => {
        if (!dragged && Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START) return;
        if (!dragged) {
          dragged = true;
          this.box.classList.add('dragging');
        }
        move(ev, grab);
        this.place();
      };
      const up = (): void => {
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        this.box.classList.remove('dragging');
        const m = this.moving?.id === id ? this.moving : null;
        this.moving = null;
        if (!dragged) {
          if (el.classList.contains('note')) this.edit(id);
          return;
        }
        const note = this.find(id);
        const sameOff = (a: Off, b: Off): boolean => (!a && !b) || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);
        if (note && m && (!sameHole(note.at, m.at) || !sameOff(note.off, m.off)))
          this.store.update((doc) => {
            const n = doc.notes?.find((o) => o.id === id);
            if (!n) return;
            n.at = m.at;
            if (m.off) n.off = m.off;
            else delete n.off;
          });
        else this.place();
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
  }

  /** The point on the desk, at a hole's height, under a point on the screen. */
  private deskPoint(clientX: number, clientY: number, y: number): THREE.Vector3 | null {
    const r = this.view.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    return this.view.rayFrom(ndc).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
  }

  /** The hole under a point on the screen, if any (not a bench instrument's terminal). */
  private holeAt(clientX: number, clientY: number): HoleRef | null {
    const r = this.view.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const hit = this.sync.pickHole(this.view.rayFrom(ndc), 2);
    return hit && !hit.terminal ? hit.ref : null;
  }

  /** Types into a note that's in the circuit. */
  private edit(id: Id): void {
    const note = this.store.doc.notes?.find((n) => n.id === id);
    if (!note) return;
    this.finish();
    this.editing = { id, at: note.at, was: note.text };
    this.redraw();
    this.focus(id);
  }

  private focus(id: Id): void {
    const s = this.shown.get(id);
    if (!s) return;
    s.text.focus();
    this.caretToEnd(s.text);
  }

  private caretToEnd(el: HTMLElement): void {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }

  /** Done typing: the text kept (a new note joins the circuit), or the note gone if it was emptied. */
  finish(): void {
    const e = this.editing;
    if (!e) return;
    const s = this.shown.get(e.id);
    const text = (s?.text.textContent ?? '').trim().slice(0, NOTE_MAX);
    this.editing = null;
    s?.text.blur();
    if (!e.id) {
      if (text) this.store.update((doc) => void (doc.notes ??= []).push({ id: allocId(doc, 'n'), at: e.at, text }));
      else this.redraw();
      return;
    }
    if (!text) return this.remove(e.id);
    if (text !== e.was)
      this.store.update((doc) => {
        const n = doc.notes?.find((m) => m.id === e.id);
        if (n) n.text = text;
      });
    else this.redraw();
  }

  /** Esc: the note as it was (a new one isn't made). */
  private cancel(): void {
    const e = this.editing;
    if (!e) return;
    this.editing = null;
    const s = this.shown.get(e.id);
    if (s) s.text.textContent = e.was;
    s?.text.blur();
    this.redraw();
  }

  private remove(id: Id): void {
    if (this.editing?.id === id) this.editing = null;
    if (!id) return this.redraw();
    if (!this.store.doc.notes?.some((n) => n.id === id)) return this.redraw();
    this.store.update((doc) => {
      doc.notes = (doc.notes ?? []).filter((n) => n.id !== id);
      if (!doc.notes.length) delete doc.notes;
    });
  }
}
