// Pointing at a hole for a moment shows a small card by the pointer: the hole's name, every leg and
// wire end in its strip (the holes joined inside the board), any probe on it, and while the power is
// on, its voltage and logic level. While the electricity is showing, pointing at a wire says its volts and amps.

import { logicLevel } from '../engine/sim/chips';
import type { HoleHit, SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import type { Seeing } from '../app/seeing';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { describePin, describeSwitching } from '../app/tools/describe';
import { boardSpec } from '../engine/breadboard';
import { holeKey, sameHole, type Id } from '../engine/circuit';
import { scopeName } from '../engine/scope';
import { READING_MS } from './card';
import { $, barred, el } from './dom';
import { partRef, probeRef, wireRef } from './refs';
import { wireReads } from './volt-key';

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

type Pointed = { hole: HoleHit; wire: null } | { hole: null; wire: Id };

export class HoverCard {
  private readonly card = $('#hcard');
  private readonly desk = $('#desk');
  /** What's pointed at, as text. */
  private at = '';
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
    private readonly seeing: Seeing,
  ) {
    const canvas = $('#viewport');
    canvas.addEventListener('pointermove', (e) => {
      this.x = e.clientX;
      this.y = e.clientY;
      if (this.shown) this.place();
    });
    canvas.addEventListener('pointerleave', () => this.hide());
    canvas.addEventListener('pointerdown', () => this.hide());
    // Turned off with E, or with the power, it has nothing more to say of the wire pointed at.
    seeing.onChange(() => this.refresh());
  }

  private pointed(): Pointed | null {
    const hole = this.tools.pointedHole;
    if (hole) return { hole, wire: null };
    const wire = this.seeing.isShown ? this.tools.pointedWire : null;
    return wire ? { hole: null, wire } : null;
  }

  refresh(): void {
    const h = this.pointed();
    const key = !h ? '' : h.hole ? `${h.hole.ref.board}|${h.hole.ref.hole}` : `wire|${h.wire}`;
    if (key !== this.at) {
      this.hide();
      this.at = key;
      if (h) this.timer = window.setTimeout(() => this.show(), DELAY_MS);
      return;
    }
    // The voltage in it changes no faster than it can be read.
    const now = performance.now();
    if (!this.shown || !h || (this.sim.isOn && !this.sim.isPaused && now - this.filled < READING_MS)) return;
    if (!this.fill(h)) this.hide();
  }

  private hide(): void {
    window.clearTimeout(this.timer);
    this.shown = false;
    this.at = '';
    this.card.classList.remove('show');
  }

  private show(): void {
    const h = this.pointed();
    if (!h || !this.fill(h)) return;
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

  /** Fills in the card; false when there's nothing to say about what's pointed at (an empty hole, power off). */
  private fill(h: Pointed): boolean {
    this.filled = performance.now();
    const card = h.hole ? this.ofHole(h.hole) : this.ofWire(h.wire);
    if (!card) return false;
    const html = card.innerHTML;
    if (html === this.html) return true;
    this.html = html;
    this.card.innerHTML = html;
    return true;
  }

  private ofWire(id: Id): HTMLElement | null {
    const reading = this.seeing.reading(id);
    const wire = this.store.doc.wires.find((w) => w.id === id);
    if (!reading || !wire) return null;
    const card = el('div');
    card.append(el('div', 'hn', `${wireRef(this.store.doc, id)} (${wire.color} wire)`));
    const row = el('div', 'hv');
    row.append(el('span', '', wireReads(reading)));
    card.append(row);
    return card;
  }

  private ofHole(h: HoleHit): HTMLElement | null {
    const name = this.holeName(h);
    const connected = h.terminal ? [] : this.connected(h);
    if (!h.terminal && !connected.length && !this.sim.result.live) return null;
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
    return card;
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
