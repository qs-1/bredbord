// The dock along the bottom of the desk, over the 3D view: Probes, and Bus trace while a CPU is on the
// desk. It shows up with the first probe or CPU, collapses to its header rather than vanishing, and its
// top edge drags to make it taller.
//
// Probes: one lane per probe, high and low drawn as a line with the highs shaded, a loose input dashed
// through the middle, with the probe's hole and reading on the left. The cursor reads every lane; a click
// drops a marker to time things against. Scroll to zoom, drag to look back. Under a wire that carries messages
// (I2C, SPI, serial, LED colours) is what they say.

import { canvasFont } from '../fonts';
import type { SceneSync } from '../app/scene-sync';
import type { Simulation, Trace } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { BusTrace, type BusViewMode } from '../engine/busview';
import { holeKey, type Id, type ProbeDoc } from '../engine/circuit';
import { Decoder, READS, roleAt, type Piece, type Role } from '../engine/decode';
import { CHIP_MODELS, LOGIC_HIGH, LOGIC_LOW, type BusRecord } from '../engine/sim/chips';
import { PROBE_COLORS } from '../view/markers';
import { arrived, FOLLOWING, scrolled, type Follow } from './busfollow';
import { $, el, setText } from './dom';
import { levelOf } from './hover';
import { icon, paintIcons } from './px';
import { probeRef } from './refs';
import { readSetting, writeSetting } from './settings';

/** A probe's colour, as its head on the desk, for CSS and the canvas. */
const probeCss = (i: number): string => `#${PROBE_COLORS[i % PROBE_COLORS.length].toString(16).padStart(6, '0')}`;

const RULER = 22;
const LANE = 40;
/** The strip under a lane with what's read off it. */
const SAYS = 22;
const MIN_SPAN = 1e-6;
const MAX_SPAN = 10;
const DRAG_START = 3;
const MIN_HEIGHT = 96;
const HEADER = 41;
/** The bus trace's live view redraws at most this often (ms): faster than that only costs frames. */
const BUS_EVERY = 100;
/** Rows drawn past the edges of the bus trace's window, so a small scroll never shows a gap. */
const BUS_SPARE = 4;

/** A stretch of circuit time, short, in whatever unit suits it. */
export function formatSpan(t: number): string {
  const a = Math.abs(t);
  if (a === 0) return '0 s';
  if (a < 1e-6) return `${+(t * 1e9).toPrecision(3)} ns`;
  if (a < 1e-3) return `${+(t * 1e6).toPrecision(3)} µs`;
  if (a < 1) return `${+(t * 1e3).toPrecision(3)} ms`;
  return `${+t.toPrecision(4)} s`;
}

/** A time on the ruler, to as many places as tell it from the next tick, `step` on. */
export function formatTick(t: number, step: number): string {
  const [unit, name] = t < 1e-6 ? [1e-9, 'ns'] : t < 1e-3 ? [1e-6, 'µs'] : t < 1 ? [1e-3, 'ms'] : [1, 's'];
  if (t === 0) return '0 s';
  const places = Math.max(0, -Math.floor(Math.log10(step / unit) + 1e-6));
  return `${(t / unit).toFixed(places)} ${name}`;
}

/** What a trace read at time `t` (NaN before it starts). */
function valueAt(trace: Trace, t: number): number {
  let lo = 0;
  let hi = trace.t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trace.t[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? trace.v[lo - 1] : NaN;
}

/** What a wire can be read as, for the menu in its lane: worked out by itself, or picked. */
const READ_AS: readonly (readonly [Role | 'auto' | 'none', string])[] = [
  ['auto', 'Auto'],
  ['serial', 'Serial'],
  ['sda', 'I2C data'],
  ['scl', 'I2C clock'],
  ['mosi', 'SPI data'],
  ['sck', 'SPI clock'],
  ['cs', 'SPI select'],
  ['pixels', 'LED colours'],
  ['none', 'Nothing'],
];
const SPEAKS: Partial<Record<Role, string>> = {
  sda: 'I2C',
  mosi: 'SPI',
  miso: 'SPI, back',
  serial: 'Serial',
  pixels: 'LED colours',
};
/** A wire somebody still has to put a probe on before a message can be read. */
const MISSING: Partial<Record<Role, string>> = {
  scl: 'Put a probe on SCL too, to read what this says',
  sck: 'Put a probe on the clock too, to read what this says',
};

/** A probe's lane: where it is, and what's read off its wire, if anything is. */
interface Lane {
  top: number;
  role: Role | null;
  decoder: Decoder | null;
  /** The other wires it's read with, or the one that isn't probed. */
  wires: { role: Role; id: Id }[];
  missing: Role | null;
}

/** The first piece that ends after `t`; they come in order. */
function firstEnding(pieces: readonly Piece[], t: number): number {
  let [lo, hi] = [0, pieces.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pieces[mid].to < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

type Tab = 'probes' | 'bus';

export class Dock {
  private readonly root = $('#dock');
  private readonly work = $('#work');
  private readonly body = el('div', 'dbody');
  private readonly tools = el('div', 'dtools');
  private readonly busTab = el('button', 'dtab', 'Bus trace');
  private readonly probesTab = el('button', 'dtab', 'Probes');
  private readonly min = el('button', 'ib dmin');
  private tab: Tab = 'probes';
  private open = false;
  /** Opened from its button with nothing in it yet: stays until something shows up in it. */
  private byHand = false;
  private collapsed = false;
  private height = 184;
  private toolsKey = '';
  /** How many probes there were last time, to notice the last one going. */
  private lastProbes = 0;

  // ---- probes ----
  private readonly lanes = el('div', 'lanes');
  private readonly lcol = el('div', 'lcol');
  private readonly lsvg = el('div', 'lsvg');
  private readonly canvas = el('canvas');
  private readonly g = this.canvas.getContext('2d')!;
  private readonly labels: { value: HTMLElement; says: HTMLElement; listen: HTMLElement }[] = [];
  private rowsKey = '';
  private rows: Lane[] = [];
  /** What people picked for a probe to be read as. */
  private readonly readAs = new Map<Id, Role | 'auto' | 'none'>();
  private span = 1;
  private frozenAt: number | null = null;
  private hoverX: number | null = null;
  private marker: number | null = null;
  private press: { x: number; end: number; moved: boolean } | null = null;
  private readonly empty = el('div', 'dempty');

  // ---- bus ----
  private busMode: BusViewMode = 'cycles';
  private busFrozen = false;
  private busCleared = -1;
  private busKey = '';
  private readonly table = el('table', 'bus');
  private readonly thead = el('thead');
  private readonly tbody = el('tbody');
  /** Spacers above and below the rows drawn, so the scrollbar covers every row kept. */
  private readonly padTop = el('tr', 'pad');
  private readonly padEnd = el('tr', 'pad');
  /** The rows drawn: a pool about the panel's height, refilled as it scrolls. */
  private readonly pool: { tr: HTMLTableRowElement; text: Text[] }[] = [];
  private readonly busView = new BusTrace();
  /** The log as it was when Freeze went on. */
  private frozenLog: readonly BusRecord[] | null = null;
  private rowH = 0;
  private busAt = 0;
  private busTimer = 0;
  private headMode: BusViewMode | null = null;
  /** Following the newest row, or scrolled back by the person. */
  private follow: Follow = FOLLOWING;
  /** Where the code last scrolled the table to, until its scroll event comes: that one isn't the person's. */
  private codeScroll: number | null = null;
  /** The table's scroll position, kept while another tab has the dock. */
  private busTop = 0;
  /** Shows while scrolled back: back to following the newest row. */
  private readonly jump = el('button', 'txt djump');

  constructor(
    private readonly store: Store,
    private readonly sync: SceneSync,
    private readonly sim: Simulation,
    private readonly tool: Tools,
  ) {
    const grip = el('div', 'grip');
    const head = el('div', 'dhead');
    this.min.append(icon('chev', true));
    head.append(this.probesTab, this.busTab, this.tools, this.min);
    this.root.append(grip, head, this.body);
    this.lcol.append(el('div', 'lsp'));
    this.lsvg.append(this.canvas);
    this.lanes.append(this.lcol, this.lsvg);
    const h = Number(readSetting('dockHeight'));
    if (h >= MIN_HEIGHT) this.height = h;
    this.collapsed = readSetting('dockMin') === '1';

    this.probesTab.addEventListener('click', () => this.show('probes'));
    this.busTab.addEventListener('click', () => this.show('bus'));
    this.min.addEventListener('click', () => {
      this.collapsed = !this.collapsed;
      writeSetting('dockMin', this.collapsed ? '1' : '0');
      this.layout();
    });
    this.tools.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-dact]');
      if (!b) return;
      const k = b.dataset.dact;
      if (k === 'unmark') this.marker = null;
      else if (k === 'cycles' || k === 'instructions') {
        this.busMode = k;
        this.follow = FOLLOWING;
      } else if (k === 'freeze') {
        this.busFrozen = !this.busFrozen;
        this.frozenLog = null;
      } else if (k === 'clear') {
        this.busCleared = this.sim.time;
        this.follow = FOLLOWING;
      }
      this.busKey = '';
      this.draw();
    });
    grip.addEventListener('pointerdown', (e) => {
      const y0 = e.clientY;
      const h0 = this.height;
      const max = $('.deskcol').clientHeight - 180;
      grip.setPointerCapture(e.pointerId);
      document.body.classList.add('dragging');
      const move = (ev: PointerEvent): void => {
        this.height = Math.max(MIN_HEIGHT, Math.min(max, h0 + y0 - ev.clientY));
        this.layout();
      };
      const up = (): void => {
        grip.removeEventListener('pointermove', move);
        document.body.classList.remove('dragging');
        writeSetting('dockHeight', String(Math.round(this.height)));
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up, { once: true });
    });
    this.listenLanes();
    this.table.append(this.thead, this.tbody);
    this.tbody.append(this.padTop, this.padEnd);
    this.jump.hidden = true;
    this.root.append(this.jump);
    this.jump.addEventListener('click', () => {
      this.follow = FOLLOWING;
      this.busKey = '';
      this.draw();
    });
    this.body.addEventListener('scroll', () => {
      if (this.tab !== 'bus' || this.body.firstChild !== this.table) return;
      const top = this.body.scrollTop;
      if (this.codeScroll !== null && Math.abs(top - this.codeScroll) < 1) {
        this.codeScroll = null;
        this.busTop = top;
      } else this.personScrolled();
      this.drawBusRows();
    });
    document.addEventListener('visibilitychange', () => this.draw());
    new ResizeObserver(() => {
      this.draw();
      if (this.tab === 'bus' && this.body.firstChild === this.table) this.drawBusRows();
    }).observe(this.body);
    store.subscribe(() => this.draw());
    sim.onChange(() => this.draw());
    sim.onFrame(() => this.draw());
    sim.onBreak((hit) => {
      const p = this.sim.probes.find((x) => x.id === hit.probe);
      if (p) this.tool.toast(`Paused: ${probeRef(this.store.doc, p.id)} went ${hit.edge === 'rise' ? 'high' : 'low'}`);
    });
    this.draw();
  }

  /** Opens the dock on a tab. */
  show(tab: Tab): void {
    this.tab = tab;
    this.open = true;
    this.byHand = true;
    this.collapsed = false;
    writeSetting('dockMin', '0');
    this.draw();
  }

  private get cpu(): Id | null {
    return this.store.doc.parts.find((p) => CHIP_MODELS[p.def]?.bus)?.id ?? null;
  }

  private layout(): void {
    const shown = this.open;
    this.root.hidden = !shown;
    this.root.classList.toggle('min', this.collapsed);
    this.root.style.height = `${this.height}px`;
    this.work.style.setProperty('--dh', shown ? `${this.collapsed ? HEADER : this.height}px` : '0px');
    this.min.dataset.tip = this.collapsed ? 'Expand' : 'Collapse';
    this.min.setAttribute('aria-label', this.min.dataset.tip);
    this.probesTab.classList.toggle('on', this.tab === 'probes');
    this.busTab.classList.toggle('on', this.tab === 'bus');
    this.busTab.hidden = !this.cpu;
  }

  private draw(): void {
    const cpu = this.cpu;
    const probes = this.sim.probes.length;
    // It appears with the first probe or CPU and goes when there's nothing left to show.
    if (probes || cpu) {
      this.byHand = false;
      if (!this.open) {
        this.open = true;
        if (!probes && cpu) this.tab = 'bus';
      }
    } else if (!this.byHand) this.open = false;
    if (this.tab === 'bus' && !cpu) this.tab = 'probes';
    // A circuit with a CPU and no probes opens on its bus.
    if (this.tab === 'probes' && !probes && cpu && this.lastProbes) this.tab = 'bus';
    this.lastProbes = probes;
    this.layout();
    if (!this.open) return;
    this.syncTools();
    this.syncJump();
    if (this.collapsed) return;
    if (this.tab === 'bus') this.drawBus();
    else this.drawProbes();
  }

  private syncTools(): void {
    let html = '';
    if (!this.collapsed) {
      if (this.tab === 'probes')
        html =
          this.marker !== null
            ? `<span class="dnote">Marker at ${formatSpan(this.marker)}</span><div class="grp"><button class="txt" data-dact="unmark">Clear marker</button></div>`
            : this.sim.probes.length
              ? '<span class="dnote">Click the trace to drop a marker</span>'
              : '';
      else
        html = `<div class="grp"><button class="txt${this.busMode === 'cycles' ? ' on' : ''}" data-dact="cycles">Cycles</button><button class="txt${this.busMode === 'instructions' ? ' on' : ''}" data-dact="instructions">Instructions</button></div><div class="grp"><button class="txt${this.busFrozen ? ' on' : ''}" data-dact="freeze" aria-pressed="${this.busFrozen}">Freeze</button></div><div class="grp"><button class="txt" data-dact="clear">Clear</button></div>`;
    }
    if (html === this.toolsKey) return;
    this.toolsKey = html;
    this.tools.innerHTML = html;
  }

  // ---- bus trace ----

  private drawBus(): void {
    const cpu = this.cpu;
    const part = cpu ? this.store.doc.parts.find((p) => p.id === cpu) : undefined;
    if (!part) return;
    if (!this.sim.result.live) {
      this.setBody(this.empty);
      setText(this.empty, 'Turn the power on to see every bus cycle');
      this.busKey = '';
      this.frozenLog = null;
      this.follow = FOLLOWING;
      this.syncJump();
      return;
    }
    if (document.hidden) return;
    let log = this.sim.busOf(part) ?? [];
    if (this.busFrozen) log = this.frozenLog ??= log.slice();
    const last = log[log.length - 1];
    const key = `${log.length}|${last?.n ?? 0}|${last?.t ?? 0}|${this.busMode}|${this.busCleared}`;
    const shown = this.body.firstChild === this.table || this.body.firstChild === this.empty;
    if (key === this.busKey && shown) return;
    // The log grows every clock cycle: the live view catches up a few times a second, not every frame.
    // A change of mode, Clear or Freeze (which reset the key) shows at once.
    const now = performance.now();
    if (this.busKey && shown && now - this.busAt < BUS_EVERY) {
      if (!this.busTimer)
        this.busTimer = window.setTimeout(
          () => {
            this.busTimer = 0;
            this.draw();
          },
          BUS_EVERY - (now - this.busAt),
        );
      return;
    }
    this.busKey = key;
    this.busAt = now;
    const wasLength = this.busView.length;
    const dropped = this.busView.update(log, this.busMode, this.busCleared);
    if (!this.busView.length) {
      this.setBody(this.empty);
      setText(this.empty, 'No cycles yet');
      this.follow = FOLLOWING;
      this.syncJump();
      return;
    }
    const fresh = this.body.firstChild !== this.table;
    // Scrolled by the person since the code last placed it, its scroll event not here yet: count it first.
    if (!fresh && Math.abs(this.body.scrollTop - this.busTop) >= 1) this.personScrolled();
    this.setBody(this.table);
    this.drawBusHead();
    this.measureRow();
    const next = arrived(this.follow, {
      added: this.busView.length - wasLength + dropped,
      dropped,
      // Back from another tab, the table starts where it was left.
      scrollTop: fresh ? this.busTop : this.body.scrollTop,
      rowHeight: this.rowH,
    });
    this.follow = next.follow;
    if (next.scrollTop === 'end') {
      this.drawBusRows(true);
      this.scrollBus(this.body.scrollHeight);
    } else {
      // Spacers first, so the position isn't cut short by the old height.
      this.drawBusRows();
      this.scrollBus(next.scrollTop);
      this.drawBusRows();
    }
    this.syncJump();
  }

  /** The person scrolled the table: following only at the bottom. */
  private personScrolled(): void {
    const top = this.body.scrollTop;
    this.codeScroll = null;
    this.busTop = top;
    this.follow = scrolled(this.follow, this.body.scrollHeight - this.body.clientHeight - top, this.rowH || 23);
    this.syncJump();
  }

  /** Scrolls the table from the code, so its scroll event isn't taken for the person scrolling. */
  private scrollBus(top: number): void {
    const was = this.body.scrollTop;
    this.body.scrollTop = top;
    const now = this.body.scrollTop;
    if (Math.abs(now - was) >= 1) this.codeScroll = now;
    this.busTop = now;
  }

  private syncJump(): void {
    const show = !this.follow.following && this.tab === 'bus' && !this.collapsed && this.body.firstChild === this.table;
    if (this.jump.hidden === show) this.jump.hidden = !show;
    if (!show) return;
    const n = this.follow.unseen;
    const text = n ? `Jump to latest · ${n.toLocaleString()} new` : 'Jump to latest';
    if (this.jump.textContent !== text) this.jump.textContent = text;
  }

  private drawBusHead(): void {
    if (this.headMode === this.busMode) return;
    this.headMode = this.busMode;
    const names =
      this.busMode === 'cycles'
        ? ['Cycle', 'Address', 'Data', 'R/W', 'Instruction']
        : ['Cycle', 'Address', 'Bytes', 'Instruction'];
    // Fixed column widths (set by these classes): sized from the few rows drawn, they'd shift as rows change.
    const cls = this.busMode === 'cycles' ? ['cn', 'ca', 'cd', 'cr', 'ct'] : ['cn', 'ca', 'cd', 'ct'];
    const tr = el('tr');
    names.forEach((n, i) => tr.append(el('th', cls[i], n)));
    this.thead.replaceChildren(tr);
    for (const pad of [this.padTop, this.padEnd]) {
      const td = el('td');
      td.colSpan = names.length;
      pad.replaceChildren(td);
    }
    for (const p of this.pool) p.tr.remove();
    this.pool.length = 0;
  }

  /** A row's height, from one drawn: what the spacers and the scroll position count in. */
  private measureRow(): void {
    if (this.rowH) return;
    this.ensurePool(1);
    const p = this.pool[0];
    p.text.forEach((t) => (t.data = '0'));
    p.tr.hidden = false;
    this.rowH = p.tr.getBoundingClientRect().height || 23;
  }

  private ensurePool(n: number): void {
    const cols = this.busMode === 'cycles' ? 5 : 4;
    while (this.pool.length < n) {
      const tr = el('tr');
      // Each cell keeps one text node, changed in place: cheaper than setting textContent.
      const text: Text[] = [];
      const td: HTMLTableCellElement[] = [];
      for (let c = 0; c < cols; c++) {
        const cell = el('td', c === 0 ? 'n' : c === 3 && cols === 5 ? 'rw' : '');
        text.push(cell.appendChild(document.createTextNode('')));
        td.push(cell);
      }
      tr.append(...td);
      this.tbody.insertBefore(tr, this.padEnd);
      this.pool.push({ tr, text });
    }
  }

  /** Fills the pool with the rows in view (or the last rows), reading them from the log, and sizes the spacers round them. */
  private drawBusRows(toEnd = false): void {
    const total = this.busView.length;
    const h = this.rowH || 23;
    const view = Math.max(1, Math.ceil(this.body.clientHeight / h));
    const count = Math.min(total, view + 2 * BUS_SPARE);
    const first = Math.max(
      0,
      toEnd ? total - count : Math.min(total - count, Math.floor(this.body.scrollTop / h) - BUS_SPARE),
    );
    this.ensurePool(count);
    const cycles = this.busMode === 'cycles';
    this.pool.forEach((p, j) => {
      const r = j < count ? this.busView.row(first + j) : null;
      if (p.tr.hidden !== j >= count) p.tr.hidden = j >= count;
      if (j >= count) return;
      const cells = r
        ? cycles
          ? [r.cycle, r.addr, r.data, r.rw, r.text]
          : [r.cycle, r.addr, r.data, r.text]
        : p.text.map(() => '');
      p.text.forEach((t, c) => {
        if (t.data !== cells[c]) t.data = cells[c];
      });
      p.tr.classList.toggle('w', !!r?.write && cycles);
    });
    const top = `${first * h}px`;
    const end = `${(total - first - count) * h}px`;
    if (this.padTop.style.height !== top) this.padTop.style.height = top;
    if (this.padEnd.style.height !== end) this.padEnd.style.height = end;
  }

  private setBody(node: HTMLElement): void {
    if (this.body.firstChild !== node) this.body.replaceChildren(node);
  }

  // ---- probes ----

  private drawProbes(): void {
    const probes = this.sim.probes;
    if (!probes.length) {
      this.setBody(this.empty);
      setText(this.empty, 'No probes');
      return;
    }
    this.setBody(this.lanes);
    if (this.marker !== null && this.marker > this.sim.time) this.marker = null;
    if (this.frozenAt !== null && this.frozenAt > this.sim.time) this.frozenAt = null;
    this.syncRows(probes);
    this.decode();
    const at = this.cursorTime();
    probes.forEach((p, i) => {
      const trace = this.sim.traces.get(p.id);
      const label = this.labels[i];
      if (!label) return;
      let text: string;
      if (!trace?.v.length) text = this.sim.isOn ? 'No voltage' : 'Nothing yet';
      else {
        const v = at !== null ? valueAt(trace, at) : trace.v[trace.v.length - 1];
        text = Number.isFinite(v) ? `${v.toFixed(2)} V, ${levelOf(v).words}` : 'Floating';
      }
      const heard = this.sim.heard(p.id);
      if (heard === 'slow') text = 'Too slow to hear';
      if (heard === 'muted') text = 'Muted';
      label.listen.classList.toggle('on', heard !== 'no');
      label.listen.setAttribute('aria-pressed', String(heard !== 'no'));
      label.listen.dataset.tip = heard === 'no' ? 'Listen to this probe' : 'Stop listening';
      setText(label.value, text);
      const { role, decoder } = this.rows[i];
      if (role && decoder) setText(label.says, `${SPEAKS[role]}${decoder.baud ? `, ${decoder.baud} baud` : ''}`);
    });
    this.paint(probes);
  }

  /** Works out what each probe's wire is for, and which are read together. */
  private syncReaders(probes: readonly ProbeDoc[]): void {
    const { doc } = this.store;
    const roles = probes.map((p): Role | null => {
      const as = this.readAs.get(p.id) ?? 'auto';
      return as === 'none' ? null : as === 'auto' ? roleAt(doc, this.sync.connectivity, p.at) : as;
    });
    let top = RULER;
    this.rows = roles.map((role, i) => {
      const read = role && READS[role];
      const row: Lane = { top, role, decoder: null, wires: [], missing: null };
      top += LANE + (read ? SAYS : 0);
      if (!role || !read) return row;
      row.wires = [{ role, id: probes[i].id }];
      for (const other of [...read.with, ...read.also]) {
        const k = roles.indexOf(other);
        if (k >= 0) row.wires.push({ role: other, id: probes[k].id });
        else if (read.with.includes(other)) row.missing = other;
      }
      if (!row.missing) row.decoder = new Decoder(role);
      return row;
    });
  }

  private decode(): void {
    for (const { decoder, wires } of this.rows) {
      const traces = wires.map(({ role, id }) => [role, this.sim.traces.get(id)] as const);
      if (decoder && traces.every(([, trace]) => trace)) decoder.update(traces as [Role, Trace][], this.sim.time);
    }
  }

  /** One label per probe: a dot in its colour in a column of its own, then its name, its hole (cut short if it must) and its reading. */
  private syncRows(probes: readonly ProbeDoc[]): void {
    // What a wire is for goes by everything on it, so any edit looks again; and each run's traces start afresh.
    const run = this.sim.since;
    const key = `${probes.map((p) => `${p.id}@${holeKey(p.at)}=${this.readAs.get(p.id)}`).join(';')}|${run}|${this.wiring()}`;
    if (key === this.rowsKey) return;
    this.rowsKey = key;
    this.syncReaders(probes);
    this.labels.length = 0;
    this.lcol.replaceChildren(el('div', 'lsp'));
    probes.forEach((p, i) => {
      const row = el('div', 'lname');
      const text = el('div', 'lt');
      const top = el('div');
      const where = this.where(p.at);
      const hole = el('span', '', where);
      hole.title = where;
      // A dot in the colour of the probe's head on the desk, so a lane is easy to match to its probe.
      const dot = el('i', 'pdot');
      dot.style.background = probeCss(i);
      top.append(el('b', '', probeRef(this.store.doc, p.id)), hole);
      const value = el('em');
      text.append(top, value);
      const { role, decoder, missing } = this.rows[i];
      const says = el('div', 'lsays');
      const pick = el('select', 'sel');
      const as = this.readAs.get(p.id) ?? 'auto';
      for (const [v, name] of READ_AS) pick.append(new Option(name, v, v === as, v === as));
      pick.setAttribute('aria-label', 'Read this wire as');
      pick.addEventListener('change', () => {
        this.readAs.set(p.id, pick.value as Role);
        this.draw();
      });
      const listen = el('button', 'ib listen');
      listen.setAttribute('aria-label', 'Listen to this probe');
      listen.append(icon('listen', true));
      listen.addEventListener('click', () => {
        this.sim.listen(this.sim.heard(p.id) === 'no' ? p.id : null);
        this.draw();
      });
      const remove = el('button', 'ib');
      remove.dataset.tip = 'Remove this probe';
      remove.setAttribute('aria-label', 'Remove this probe');
      remove.append(icon('close', true));
      remove.addEventListener('click', () => this.tool.removeProbe(p.id));
      // Where it is it stays: what comes up as the mouse goes over the row comes up either side of it.
      row.append(dot, text, pick, listen, remove);
      this.lcol.append(row);
      if (decoder || missing) {
        if (role) says.textContent = SPEAKS[role]!;
        this.lcol.append(says);
      }
      this.labels.push({ value, says, listen });
    });
    paintIcons(this.lcol);
  }

  /** Changes whenever parts or wires do, which can change what a wire is for. */
  private wiring(): number {
    const { doc } = this.store;
    if (doc !== this.wiredDoc || this.sync.connectivity !== this.wiredBy) this.wired++;
    this.wiredDoc = doc;
    this.wiredBy = this.sync.connectivity;
    return this.wired;
  }
  private wired = 0;
  private wiredDoc: unknown = null;
  private wiredBy: unknown = null;

  /** A probe's hole, as its lane is labelled. */
  private where(at: ProbeDoc['at']): string {
    const hole = this.sync.hole(at);
    const name = hole?.name ?? at.hole;
    const board =
      this.store.doc.boards.filter((b) => !b.on).length > 1 ? `Board ${this.sync.boardNumber(at.board)}, ` : '';
    if (hole?.kind === 'rail' && hole.rail)
      return `${board}${hole.rail[0] === 'T' ? 'top' : 'bottom'} ${hole.rail[1] === '+' ? '+' : '−'} rail, hole ${name.slice(2)}`;
    return `${board}hole ${name}`;
  }

  private get end(): number {
    return this.frozenAt ?? this.sim.time;
  }

  private cursorTime(): number | null {
    const w = this.canvas.clientWidth;
    if (this.hoverX === null || !w || this.press?.moved) return null;
    return this.end - this.span + (this.hoverX / w) * this.span;
  }

  private clampEnd(end: number): number {
    const now = this.sim.time;
    const oldest = Math.max(0, now - MAX_SPAN - 1);
    return Math.max(Math.min(now, oldest + this.span), Math.min(now, end));
  }

  private listenLanes(): void {
    const c = this.canvas;
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const w = c.clientWidth;
        if (!w) return;
        const span = Math.max(MIN_SPAN, Math.min(MAX_SPAN, this.span * Math.exp(e.deltaY * 0.0015)));
        if (this.frozenAt === null && this.sim.isOn && !this.sim.isPaused) this.span = span;
        else {
          const t = this.end - this.span + (e.offsetX / w) * this.span;
          this.span = span;
          this.frozenAt = this.clampEnd(t + (1 - e.offsetX / w) * span);
        }
        this.draw();
      },
      { passive: false },
    );
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.press = { x: e.clientX, end: this.end, moved: false };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      this.hoverX = e.offsetX;
      const p = this.press;
      if (p && (p.moved || Math.abs(e.clientX - p.x) > DRAG_START)) {
        p.moved = true;
        const end = p.end - ((e.clientX - p.x) / c.clientWidth) * this.span;
        if (end >= this.sim.time) {
          this.frozenAt = null;
          p.x = e.clientX;
          p.end = this.sim.time;
        } else this.frozenAt = this.clampEnd(end);
      }
      this.draw();
    });
    c.addEventListener('pointerup', () => {
      const p = this.press;
      this.press = null;
      if (!p || p.moved) return this.draw();
      const at = this.cursorTime();
      if (at === null) return;
      const near = this.marker !== null && Math.abs(((this.marker - at) / this.span) * c.clientWidth) < 5;
      this.marker = near ? null : at;
      this.draw();
    });
    c.addEventListener('pointerleave', () => {
      if (this.press) return;
      this.hoverX = null;
      this.draw();
    });
  }

  private paint(probes: readonly ProbeDoc[]): void {
    const ratio = window.devicePixelRatio || 1;
    const w = this.lsvg.clientWidth;
    const last = this.rows[this.rows.length - 1];
    const h = last.top + LANE + (last.decoder || last.missing ? SAYS : 0);
    if (!w) return;
    if (this.canvas.width !== Math.round(w * ratio) || this.canvas.height !== Math.round(h * ratio)) {
      this.canvas.width = Math.round(w * ratio);
      this.canvas.height = Math.round(h * ratio);
      this.canvas.style.height = `${h}px`;
    }
    const g = this.g;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    const end = this.end;
    const start = end - this.span;
    const xOf = (t: number): number => ((t - start) / this.span) * w;

    // The time scale: no more than six ticks, at round numbers of circuit time.
    const steps = [1, 2, 5]
      .flatMap((m) => [-7, -6, -5, -4, -3, -2, -1, 0, 1].map((e) => m * 10 ** e))
      .sort((a, b) => a - b);
    const step = steps.find((s) => this.span / s <= 6) ?? 10;
    g.font = canvasFont('ui', 400, 11);
    g.textBaseline = 'alphabetic';
    for (let t = Math.ceil(start / step) * step; t <= end + 1e-12; t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      g.fillStyle = 'rgba(31,29,26,.06)';
      g.fillRect(x - 0.5, 16, 1, h - 16);
      g.fillStyle = '#7b756b';
      if (t >= 0) g.fillText(formatTick(+t.toPrecision(12), step), x + 4, 15);
    }
    g.fillStyle = 'rgba(31,29,26,.10)';
    g.fillRect(0, RULER, w, 1);

    probes.forEach((p, i) => {
      const { top, decoder, missing } = this.rows[i];
      const below = top + LANE + (decoder || missing ? SAYS : 0);
      g.fillStyle = 'rgba(31,29,26,.10)';
      g.fillRect(0, below, w, 1);
      if (decoder) this.says(decoder.pieces, start, end, xOf, top + LANE - 3, probeCss(i));
      else if (missing) {
        g.font = canvasFont('ui', 400, 11);
        g.fillStyle = '#7b756b';
        g.fillText(MISSING[missing]!, 8, top + LANE + 11);
      }
      const trace = this.sim.traces.get(p.id);
      if (trace?.t.length) this.trace(trace, start, end, xOf, top + 9, top + 31, top + 20, probeCss(i));
    });
    if (!this.sim.isOn && !probes.some((p) => this.sim.traces.get(p.id)?.t.length)) {
      g.font = canvasFont('ui', 400, 12.5);
      g.fillStyle = '#7b756b';
      g.textAlign = 'center';
      g.fillText('Turn the power on to see what each probe sees', w / 2, (RULER + h) / 2 + 4);
      g.textAlign = 'start';
    }

    if (this.marker !== null) {
      const x = Math.round(xOf(this.marker)) + 0.5;
      if (x >= 0 && x <= w) {
        g.strokeStyle = '#1f1d1a';
        g.setLineDash([4, 3]);
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
        g.setLineDash([]);
        g.fillStyle = '#1f1d1a';
        g.beginPath();
        g.roundRect(x - 7, 2, 14, 14, 2);
        g.fill();
        g.fillStyle = '#fff';
        g.font = canvasFont('code', 400, 10);
        g.textAlign = 'center';
        g.fillText('M', x, 13);
        g.textAlign = 'start';
      }
    }
    const at = this.cursorTime();
    if (at === null) return;
    const x = Math.round(xOf(at)) + 0.5;
    g.fillStyle = '#7b756b';
    g.fillRect(x - 0.5, 0, 1, h);
    const label = formatSpan(at) + (this.marker !== null ? `, ${formatSpan(at - this.marker)} from M` : '');
    g.font = canvasFont('ui', 400, 11);
    const tw = g.measureText(label).width + 12;
    const lx = Math.min(x + 6, w - tw - 2);
    g.fillStyle = '#1f1d1a';
    g.beginPath();
    g.roundRect(lx, 2, tw, 16, 3);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(label, lx + 6, 14);
  }

  /** What was read off a wire, each piece under where it came: as much of it as there's room for. */
  private says(
    pieces: readonly Piece[],
    start: number,
    end: number,
    xOf: (t: number) => number,
    top: number,
    color: string,
  ): void {
    const g = this.g;
    const height = 16;
    g.font = canvasFont('code', 400, 11);
    g.textAlign = 'center';
    const wide = (s: string): number => s.length * this.codeWidth();
    let k = firstEnding(pieces, start);
    const box = (a: number, b: number, bad: boolean): void => {
      g.fillStyle = bad ? '#e2362a26' : `${color}26`;
      g.fillRect(a, top, Math.max(1, b - a - 1), height);
    };
    const write = (text: string, a: number, b: number, bad: boolean): void => {
      g.fillStyle = bad ? '#b3261c' : '#1f1d1a';
      // Kept in view while its piece runs off the edge.
      const [x0, x1] = [Math.max(a, 0), Math.min(b, g.canvas.clientWidth)];
      if (x1 - x0 >= wide(text)) g.fillText(text, (x0 + x1) / 2, top + 12);
    };
    for (; k < pieces.length && pieces[k].from <= end; k++) {
      const piece = pieces[k];
      const [a, b] = [xOf(piece.from), xOf(piece.to)];
      if (piece.kind === 'mark') {
        // Starts and stops are a line, with their letter where nothing's in the way.
        g.fillStyle = color;
        g.fillRect(Math.round(a), top, 1, height);
        continue;
      }
      const bad = piece.kind === 'bad';
      // Letters too narrow to read one by one are read as a line of text.
      let [text, to] = [piece.text, b];
      if (piece.char && b - a < wide(text) + 4) {
        text = '';
        let j = k;
        for (; j < pieces.length && pieces[j].char && pieces[j].from <= end; j++) {
          // A rest longer than a few letters starts another line of text.
          if (j > k && pieces[j].from - pieces[j - 1].to > 3 * (piece.to - piece.from)) break;
          text += pieces[j].text === '␣' ? ' ' : pieces[j].text;
          to = xOf(pieces[j].to);
        }
        k = j - 1;
        box(a, to, false);
        const room = Math.floor((to - Math.max(a, 0) - 4) / this.codeWidth());
        if (room < text.length) text = room > 2 ? `${text.slice(0, room - 1)}…` : '';
        write(text, a, to, false);
        continue;
      }
      // Many in one pixel are drawn as one.
      while (b - a < 1 && k + 1 < pieces.length && pieces[k + 1].from <= end && xOf(pieces[k + 1].to) - a < 1) k++;
      box(a, b, bad);
      if (piece.long && b - a > wide(piece.long) + 6) text = piece.long;
      write(text, a, b, bad);
    }
    g.textAlign = 'start';
  }

  private charWidth = 0;
  /** How wide a letter of the code font is at 11 px, measured once it's loaded. */
  private codeWidth(): number {
    if (!this.charWidth || !document.fonts.check(canvasFont('code', 400, 11)))
      this.charWidth = this.g.measureText('0').width;
    return this.charWidth;
  }

  /** A lane in its probe's colour: high at the top, low at the bottom, in between half way, highs shaded, loose dashed through the middle. */
  private trace(
    trace: Trace,
    start: number,
    end: number,
    xOf: (t: number) => number,
    yh: number,
    yl: number,
    ym: number,
    color: string,
  ): void {
    const g = this.g;
    const { t, v } = trace;
    const yOf = (x: number): number => (x >= LOGIC_HIGH ? yh : x <= LOGIC_LOW ? yl : ym);
    let k = 0;
    while (k + 1 < t.length && t[k + 1] <= start) k++;
    if (t[k] > end) return;
    const loose: [number, number][] = [];
    // Highs shaded, and the line drawn, in the probe's colour.
    g.fillStyle = `${color}1f`;
    for (let j = k; j < t.length && t[j] <= end; j++) {
      if (!(v[j] >= LOGIC_HIGH)) continue;
      const a = Math.max(0, xOf(t[j]));
      const b = Math.min(xOf(end), j + 1 < t.length ? xOf(t[j + 1]) : xOf(end));
      if (b > a) g.fillRect(a, yh, b - a, yl - yh);
    }
    g.strokeStyle = color;
    g.lineWidth = 1.5;
    g.lineJoin = 'miter';
    g.beginPath();
    let drawing = false;
    let lastX = -Infinity;
    for (; k < t.length && t[k] <= end; k++) {
      const x0 = Math.max(0, xOf(t[k]));
      const x1 = Math.min(xOf(end), k + 1 < t.length ? xOf(t[k + 1]) : xOf(end));
      if (x1 < 0) continue;
      if (!Number.isFinite(v[k])) {
        loose.push([x0, x1]);
        drawing = false;
        continue;
      }
      const y = yOf(v[k]);
      if (!drawing) g.moveTo(x0, y);
      else g.lineTo(x0, y);
      if (x1 - lastX >= 0.5 || k + 1 >= t.length) g.lineTo(x1, y);
      lastX = x1;
      drawing = true;
    }
    g.stroke();
    if (!loose.length) return;
    g.strokeStyle = '#7b756b';
    g.setLineDash([3, 3]);
    g.beginPath();
    for (const [a, b] of loose) {
      g.moveTo(a, ym);
      g.lineTo(b, ym);
    }
    g.stroke();
    g.setLineDash([]);
  }
}
