// Pointing at a hole for a moment shows a small card by the pointer: the hole's name, every leg and
// wire end in its strip (the holes joined inside the board), any probe on it, and while the power is
// on, its voltage and logic level. Where a circuit is looked at by somebody who didn't build it (Play), pointing at
// a part says what it is too.

import { logicLevel } from '../engine/sim/chips';
import type { HoleHit, SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { describePin, describeSwitching } from '../app/tools/describe';
import { boardSpec } from '../engine/breadboard';
import { holeKey, sameHole, type Id } from '../engine/circuit';
import { scopeName } from '../engine/scope';
import { READING_MS } from './card';
import { $, barred, el } from './dom';
import { allRefs, partRef, probeRef, wireRef } from './refs';

const DELAY_MS = 300;

/** A voltage's logic level, as a marker class and words. */
export function levelOf(v: number): { cls: string; words: string } {
  switch (logicLevel(v)) {
    case 'floating':
      return { cls: 'loose', words: 'floating' };
    case 'high':
      return { cls: 'hi', words: 'high' };
    case 'low':
      return { cls: '', words: 'low' };
    case 'between':
      return { cls: 'mid', words: 'in between' };
  }
}

export class HoverCard {
  private readonly card = $('#hcard');
  private readonly desk = $('#desk');
  private hole = '';
  private timer = 0;
  private shown = false;
  private x = 0;
  private y = 0;
  private html = '';
  private filled = 0;

  constructor(
    private readonly store: Store,
    private readonly tools: Tools,
    private readonly sync: SceneSync,
    private readonly sim: Simulation,
  ) {
    const canvas = $('#viewport');
    canvas.addEventListener('pointermove', (e) => {
      this.x = e.clientX;
      this.y = e.clientY;
      if (this.shown) this.place();
    });
    canvas.addEventListener('pointerleave', () => this.hide());
    canvas.addEventListener('pointerdown', () => this.hide());
  }

  refresh(): void {
    const h = this.tools.pointedHole;
    const thing = h || !this.tools.isVisiting ? null : this.tools.pointedThing;
    const key = h ? `${h.ref.board}|${h.ref.hole}` : (thing?.id ?? '');
    if (key !== this.hole) {
      this.hide();
      this.hole = key;
      if (key) this.timer = window.setTimeout(() => this.show(), DELAY_MS);
      return;
    }
    // The voltage in it changes no faster than it can be read.
    const now = performance.now();
    if (!this.shown || !key || (this.sim.isOn && !this.sim.isPaused && now - this.filled < READING_MS)) return;
    if (!(h ? this.fill(h) : this.name(thing!))) this.hide();
  }

  private hide(): void {
    window.clearTimeout(this.timer);
    this.shown = false;
    this.hole = '';
    this.card.classList.remove('show');
  }

  private show(): void {
    const h = this.tools.pointedHole;
    const thing = this.tools.pointedThing;
    if (!(h ? this.fill(h) : thing && this.name(thing))) return;
    this.shown = true;
    this.card.classList.add('show');
    this.place();
  }

  private place(): void {
    const d = this.desk.getBoundingClientRect();
    const c = this.card;
    let x = this.x - d.left + 16;
    let y = this.y - d.top + 18;
    if (x + c.offsetWidth > d.width - 8) x = this.x - d.left - c.offsetWidth - 12;
    if (y + c.offsetHeight > d.height - 8) y = this.y - d.top - c.offsetHeight - 12;
    c.style.left = `${x}px`;
    c.style.top = `${y}px`;
  }

  /** What a part or an instrument is, by the name its card has; false when there's nothing to say. */
  private name(thing: { id: Id }): boolean {
    this.filled = performance.now();
    const [what, ...more] = this.tools.hoverFields;
    if (!what) return false;
    const ref = allRefs(this.store.doc).get(thing.id);
    const card = el('div');
    card.append(barred('div', 'hn', ref ? `${ref}, ${what}` : what));
    if (more.length) card.append(barred('div', 'hl', more.join(', ')));
    return this.put(card);
  }

  /** Fills in the card for a hole; false when there's nothing to say about it (an empty hole, power off). */
  private fill(h: HoleHit): boolean {
    this.filled = performance.now();
    const name = this.holeName(h);
    const connected = h.terminal ? [] : this.connected(h);
    if (!h.terminal && !connected.length && !this.sim.result.live) return false;
    const card = el('div');
    card.append(barred('div', 'hn', name));
    if (!h.terminal) {
      if (connected.length) {
        card.append(el('div', 'hl', 'Connected to'));
        const ul = el('ul');
        for (const c of connected) ul.append(barred('li', '', c));
        card.append(ul);
      }
    }
    if (this.sim.result.live) {
      const row = el('div', 'hv');
      const v = this.sim.result.volts(h.ref);
      const sw = this.sim.switching(h.ref);
      if (v === null) row.append(el('span', 'mut', 'No voltage'));
      else if (sw) row.append(el('span', 'lv sw'), document.createTextNode(describeSwitching(sw)));
      else {
        const lv = levelOf(v);
        row.append(
          el('span', `lv${lv.cls ? ` ${lv.cls}` : ''}`),
          document.createTextNode(Number.isFinite(v) ? `${v.toFixed(2)} V, ${lv.words}` : 'Floating, nothing sets it'),
        );
      }
      card.append(row);
    }
    return this.put(card);
  }

  private put(card: HTMLElement): true {
    const html = card.innerHTML;
    if (html !== this.html) this.card.innerHTML = this.html = html;
    return true;
  }

  private holeName(h: HoleHit): string {
    if (h.terminal) {
      const meter = this.sync.meter(h.ref.board);
      const scope = this.sync.scope(h.ref.board);
      const generator = this.sync.generator(h.ref.board);
      const what = meter ? 'Multimeter' : scope ? scopeName(scope) : generator ? 'Signal generator' : 'Bench supply';
      return `${what}, ${h.ref.hole} terminal`;
    }
    const doc = this.store.doc;
    const board = doc.boards.filter((b) => !b.on).length > 1 ? `Board ${this.sync.boardNumber(h.board.id)}, ` : '';
    const hole = h.hole;
    if (hole.kind === 'rail' && hole.rail) {
      const side = hole.rail[0] === 'T' ? 'Top' : 'Bottom';
      return `${board}${side} ${hole.rail[1] === '+' ? '+' : '−'} rail, hole ${hole.name.slice(2)}`;
    }
    return `${board}${hole.name}`;
  }

  /** Every leg, wire end and probe in the strip of holes joined to this one inside the board. */
  private connected(h: HoleHit): string[] {
    const doc = this.store.doc;
    const spec = boardSpec(h.board.type);
    const strip = spec.holes.filter((x) => x.group === h.hole.group).map((x) => ({ board: h.ref.board, hole: x.name }));
    const out: string[] = [];
    for (const ref of strip) {
      const occ = this.sync.occupancy.get(holeKey(ref));
      if (occ?.kind === 'part') {
        const part = doc.parts.find((p) => p.id === occ.id);
        if (part) out.push(`${partRef(doc, part.id)}, ${lower(describePin(part, occ.pin))}`);
      } else if (occ?.kind === 'wire') {
        const w = doc.wires.find((x) => x.id === occ.id);
        if (w) out.push(`${wireRef(doc, w.id)} (${w.color} wire)`);
      }
      for (const p of doc.probes ?? []) if (sameHole(p.at, ref)) out.push(`Probe ${probeRef(doc, p.id)}`);
    }
    return [...new Set(out)];
  }
}

/** "Red LED anode (+)" reads better as "red LED anode (+)" after a comma, but chip names keep their case. */
function lower(s: string): string {
  return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}
