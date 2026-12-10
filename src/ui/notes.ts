// Notes on the board: short labels pinned to holes ("Clock", "A register", "Press to reset"), drawn
// over the 3D view as HTML so they stay sharp and readable however the view turns. N on a hole, or the
// Note tile in the parts panel, starts one; it's typed straight into the label (Enter to finish, Esc
// to leave it as it was). Clicking a note types into it again, dragging it moves it to another hole,
// and its × deletes it. Shift+N hides or shows them all. In the circuit page's player they're read
// only. A note joins the circuit only once it has text, so each change is one step to undo.

import './notes.css';
import * as THREE from 'three';
import { allocId, NOTE_MAX, sameHole, type HoleRef, type Id, type NoteDoc } from '../engine/circuit';
import type { SceneSync } from '../app/scene-sync';
import type { Store } from '../app/store';
import type { View } from '../view/view';

const HIDDEN_KEY = 'breadboard-sim/notes-hidden';
/** A press that moves less than this (px) is a click: it types into the note rather than moving it. */
const DRAG_START = 4;

interface Shown {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  /** The transform last written, so a still view writes nothing. */
  at: string;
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

export class NoteLayer {
  private readonly box: HTMLDivElement;
  private readonly shown = new Map<Id, Shown>();
  /** The note being typed into: one in the circuit, or a new one (id '') not in it yet. */
  private editing: { id: Id; at: HoleRef; was: string } | null = null;
  /** A note being dragged to another hole, and the hole it's over now. */
  private moving: { id: Id; at: HoleRef } | null = null;
  private hidden: boolean;
  private readonly v = new THREE.Vector3();
  private readonly ray = new THREE.Raycaster();

  /** Something to say in passing ("Notes hidden"). */
  toast: (text: string) => void = () => {};
  /** Hidden or shown: the bar's Hide notes tick follows. */
  onHiddenChange: () => void = () => {};

  constructor(
    parent: HTMLElement,
    private readonly view: View,
    private readonly store: Store,
    private readonly sync: SceneSync,
    /** Read only: shown, but not typed into, moved or deleted (the circuit page's player). */
    private readonly readOnly = false,
  ) {
    this.box = document.createElement('div');
    this.box.className = `notes${readOnly ? ' read' : ''}`;
    this.box.setAttribute('aria-label', 'Notes');
    parent.append(this.box);
    this.hidden = !readOnly && localStorage.getItem(HIDDEN_KEY) === '1';
    this.box.classList.toggle('off', this.hidden);
    store.subscribe(() => this.redraw());
    this.redraw();
    requestAnimationFrame(this.frame);
  }

  get count(): number {
    return this.store.doc.notes?.length ?? 0;
  }

  get isHidden(): boolean {
    return this.hidden;
  }

  /** Shift+N, or the player's Notes button. */
  setHidden(on: boolean, say = true): void {
    if (on === this.hidden) return;
    this.hidden = on;
    this.box.classList.toggle('off', on);
    if (!this.readOnly) localStorage.setItem(HIDDEN_KEY, on ? '1' : '0');
    this.onHiddenChange();
    if (say && this.count) this.toast(on ? 'Notes hidden. Shift N shows them' : 'Notes shown');
  }

  toggle(): void {
    if (!this.count && !this.editing) return this.toast('No notes yet. N on a hole adds one');
    this.setHidden(!this.hidden);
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
    for (const [id, s] of this.shown) if (!keep.has(id)) (s.el.remove(), this.shown.delete(id));
    for (const n of list) {
      const s = this.shown.get(n.id) ?? this.make(n.id);
      const typing = this.editing?.id === n.id;
      s.el.classList.toggle('editing', typing);
      if (typing !== s.text.isContentEditable) editable(s.text, typing);
      // Text typed so far stays put while it's being typed.
      if (!typing && s.text.textContent !== n.text) s.text.textContent = n.text;
      s.el.setAttribute('aria-label', n.text ? `Note: ${n.text}` : 'New note');
    }
    this.place();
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
    this.box.append(el);
    const s: Shown = { el, text, at: '' };
    this.shown.set(id, s);
    if (!this.readOnly) this.wire(id, s, x);
    return s;
  }

  private readonly frame = (): void => {
    requestAnimationFrame(this.frame);
    if (!this.hidden && this.shown.size) this.place();
  };

  /** Each label over its hole, as the view is now. */
  private place(): void {
    const canvas = this.view.renderer.domElement.getBoundingClientRect();
    const stage = this.box.getBoundingClientRect();
    for (const n of this.notes()) {
      const s = this.shown.get(n.id);
      if (!s) continue;
      const at = this.moving?.id === n.id ? this.moving.at : n.at;
      const world = this.sync.holeWorld(at);
      let t = 'none';
      if (world) {
        this.v.copy(world).project(this.view.camera);
        if (this.v.z <= 1 && Math.abs(this.v.x) <= 1.2 && Math.abs(this.v.y) <= 1.2) {
          const x = canvas.left - stage.left + ((this.v.x + 1) / 2) * canvas.width;
          const y = canvas.top - stage.top + ((1 - this.v.y) / 2) * canvas.height;
          t = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, calc(-100% - 13px))`;
        }
      }
      if (t === s.at) continue;
      s.at = t;
      s.el.hidden = t === 'none';
      if (t !== 'none') s.el.style.transform = t;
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
      this.place();
    });
    s.text.addEventListener('blur', () => {
      // Clicking its × also blurs it: that click deletes it instead.
      window.setTimeout(() => this.editing?.id === id && this.finish(), 120);
    });
    s.el.addEventListener('pointerdown', (e) => {
      if (this.editing?.id === id || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX;
      const y0 = e.clientY;
      let dragged = false;
      s.el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent): void => {
        if (!dragged && Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START) return;
        if (!dragged) {
          dragged = true;
          s.el.classList.add('dragging');
        }
        // The label hangs above its hole: the hole wanted is under the dot, below the pointer.
        const hit = this.holeAt(ev.clientX, ev.clientY + 13 + s.el.offsetHeight / 2);
        if (hit) this.moving = { id, at: hit };
        this.place();
      };
      const up = (): void => {
        s.el.removeEventListener('pointermove', move);
        s.el.removeEventListener('pointerup', up);
        s.el.removeEventListener('pointercancel', up);
        s.el.classList.remove('dragging');
        const to = this.moving?.id === id ? this.moving.at : null;
        this.moving = null;
        if (!dragged) return this.edit(id);
        const note = this.store.doc.notes?.find((n) => n.id === id);
        if (note && to && !sameHole(note.at, to))
          this.store.update((doc) => {
            const n = doc.notes?.find((m) => m.id === id);
            if (n) n.at = to;
          });
        else this.place();
      };
      s.el.addEventListener('pointermove', move);
      s.el.addEventListener('pointerup', up);
      s.el.addEventListener('pointercancel', up);
    });
  }

  /** The hole under a point on the screen, if any (not a bench instrument's terminal). */
  private holeAt(clientX: number, clientY: number): HoleRef | null {
    const r = this.view.renderer.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.view.camera);
    const hit = this.sync.pickHole(this.ray.ray, 2);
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
