// "On this desk" in the parts panel: every part, instrument and breadboard by its reference name, and the wires.
// Pointing at a line lights what it stands for on the desk; a click selects it and goes to it if it's out of sight.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { deskLines, itemsOf, shownLines, type DeskLine } from '../shared/on-desk';
import { el, setText } from './dom';
import { icon } from './px';

interface Row {
  root: HTMLButtonElement;
  ref: HTMLElement;
  name: HTMLElement;
  value: HTMLElement;
  said: HTMLElement;
  /** What it says, to leave it alone while that stays the same. */
  text: string;
  line: DeskLine;
}

const keyOf = (l: DeskLine): string => `${l.kind} ${l.id}`;

export class DeskList {
  private readonly rows = new Map<string, Row>();
  private readonly headings = new Map<string, HTMLElement>();
  private lines: DeskLine[] = [];
  /** The circuit has changed since the lines were made. */
  private stale = true;
  private shown = '';
  private query = '';
  /** The lines that are there, in their order. */
  private order = '';

  constructor(
    private readonly box: HTMLElement,
    private readonly store: Store,
    private readonly tools: Tools,
    private readonly sim: Simulation,
  ) {
    store.subscribe(() => (this.stale = true));
    const rowAt = (e: Event): Row | undefined => {
      const at = (e.target as Element).closest<HTMLElement>('.dline');
      return at ? this.rows.get(at.dataset.key!) : undefined;
    };
    const point = (row: Row | undefined): void => tools.point(row ? itemsOf(store.doc, row.line) : []);
    box.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'touch') point(rowAt(e));
    });
    box.addEventListener('pointerleave', () => point(undefined));
    box.addEventListener('focusin', (e) => point(rowAt(e)));
    box.addEventListener('focusout', () => point(undefined));
    box.addEventListener('click', (e) => {
      const row = rowAt(e);
      if (row) this.pick(row, e.ctrlKey || e.metaKey || e.shiftKey);
    });
    box.addEventListener('keydown', (e) => {
      const row = rowAt(e);
      if (!row) return;
      // Picked with a key, the list keeps the keys, to go on to the next line.
      if (e.key === 'Enter' || e.key === ' ') this.pick(row, e.ctrlKey || e.metaKey || e.shiftKey);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') this.step(row.root, e.key === 'ArrowDown' ? 1 : -1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
  }

  /** Called when a line is picked. */
  onPick: () => void = () => {};

  /** What's typed in the search box. */
  search(query: string): void {
    this.query = query;
    this.box.scrollTop = 0;
    this.refresh();
  }

  /** Into the list from the search box: to its first line, or picking it. */
  enter(pick: boolean): void {
    const first = this.box.querySelector<HTMLElement>('.dline');
    const row = first && this.rows.get(first.dataset.key!);
    if (!row) return;
    if (pick) this.pick(row, false);
    else row.root.focus();
  }

  refresh(): void {
    if (this.box.hidden) return;
    const { doc } = this.store;
    if (this.stale) this.lines = deskLines(doc);
    const problems = this.sim.isOn ? this.sim.result.problems : [];
    const shown = JSON.stringify([this.query, problems.map((p) => [p.partId, p.wireId, p.message])]);
    if (this.stale || shown !== this.shown) {
      this.stale = false;
      this.shown = shown;
      this.lay(shownLines(doc, this.lines, this.query, problems));
    }
    const on = new Set(this.tools.selected.map((s) => s.id));
    for (const { root, line } of this.rows.values()) {
      const is = on.has(line.id);
      if (is !== root.classList.contains('on')) {
        root.classList.toggle('on', is);
        root.setAttribute('aria-pressed', String(is));
      }
    }
  }

  /** Puts the lines in, using the rows that are there already, and keeps the one at the top of what's seen where it is. */
  private lay(lines: readonly DeskLine[]): void {
    const { box } = this;
    // The same lines as before, as when a value is changed or a knob turned: only the words on them can be different.
    const order = JSON.stringify([this.query.trim(), lines.map((l) => [keyOf(l), l.problems])]);
    if (order === this.order) {
      for (const line of lines) this.row(keyOf(line), line);
      return;
    }
    this.order = order;
    const top = box.scrollTop;
    // In the order they're shown: this.rows has them in the order they were made.
    const inView = (row: HTMLElement): boolean => row.offsetTop + row.offsetHeight > top;
    const held = top > 0 ? [...box.querySelectorAll<HTMLElement>('.dline')].find(inView) : undefined;
    const was = held?.offsetTop ?? 0;

    const keep = new Set<string>();
    const nodes: HTMLElement[] = [];
    let section = '';
    for (const line of lines) {
      // Looked for, what fits is a list of its own.
      if (line.section !== section && !this.query.trim()) nodes.push(this.heading(line.section));
      section = line.section;
      const key = keyOf(line);
      keep.add(key);
      nodes.push(this.row(key, line));
    }
    for (const [key, row] of this.rows)
      if (!keep.has(key)) {
        row.root.remove();
        this.rows.delete(key);
      }
    if (!nodes.length) {
      const query = this.query.trim();
      nodes.push(el('div', 'none', query ? `Nothing called “${query}” on this desk` : 'Nothing on this desk yet'));
    }
    const wanted = new Set<Element>(nodes);
    for (const child of [...box.children]) if (!wanted.has(child)) child.remove();
    // Only what's out of place moves, so the one with the keys on it keeps them.
    let at = box.firstElementChild;
    for (const node of nodes) {
      if (node === at) at = at.nextElementSibling;
      else box.insertBefore(node, at);
    }
    if (held?.isConnected) box.scrollTop = top + held.offsetTop - was;
  }

  private heading(section: string): HTMLElement {
    let h = this.headings.get(section);
    if (!h) this.headings.set(section, (h = el('h3', '', section)));
    return h;
  }

  private row(key: string, line: DeskLine): HTMLElement {
    let row = this.rows.get(key);
    if (!row) {
      const root = el('button', 'dline');
      root.dataset.key = key;
      root.setAttribute('aria-pressed', 'false');
      const [ref, name, value, said] = ['r', 'n', 'v', 'p'].map((c) => el('span', c));
      root.append(ref, name, value, said);
      this.rows.set(key, (row = { root, ref, name, value, said, text: '', line }));
    }
    row.line = line;
    const text = JSON.stringify([line.ref, line.name, line.value, line.problems]);
    if (text !== row.text) {
      row.text = text;
      setText(row.ref, line.ref);
      setText(row.name, line.name);
      setText(row.value, line.value);
      row.said.hidden = !line.problems.length;
      row.said.replaceChildren(
        ...line.problems.map((p) => {
          const b = el('span');
          b.append(icon('warn', true), p);
          return b;
        }),
      );
    }
    return row.root;
  }

  private pick(row: Row, add: boolean): void {
    // Out of the way first, if it's a sheet over the desk: what's in sight goes by that.
    this.onPick();
    this.tools.pick(itemsOf(this.store.doc, row.line), add);
  }

  private step(from: HTMLElement, by: 1 | -1): void {
    const all = [...this.box.querySelectorAll<HTMLElement>('.dline')];
    all[all.indexOf(from) + by]?.focus();
  }
}
