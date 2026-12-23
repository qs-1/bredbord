// The Schematic view: the circuit drawn as a schematic, over the desk, kept up to date as the circuit
// changes. Its sheets sit in a strip along the top; drag or scroll to move about, pinch or the desk's
// zoom buttons to zoom. Pointing at a wire lights its whole net; clicking a net's tag goes to the
// next sheet it is on. Download PDF saves every sheet.

import type { CircuitDoc } from '../engine/circuit';
import { drawSchematic, SHEET_H, SHEET_W, type Schematic } from '../engine/schematic/schematic';
import { download, el, safeFileName } from './dom';
import { schematicPdf } from './pdf';
import { icon } from './px';
import { partRef, sourceRef } from './refs';
import { sheetSvg } from './schematic-svg';

const today = (): string =>
  new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export function schematicOf(doc: CircuitDoc, title: string): Schematic {
  const parts = new Set(doc.parts.map((p) => p.id));
  return drawSchematic(doc, {
    refOf: (id) => (parts.has(id) ? partRef(doc, id) : sourceRef(doc, id)),
    title,
    date: today(),
  });
}

export interface SchematicSource {
  readonly doc: CircuitDoc;
  subscribe?(fn: () => void): () => void;
}

/** An arrow key shows this much more of what's that way, px, as on the desk. */
const KEY_PAN = 90;

export class SchematicView {
  private root: HTMLElement | null = null;
  private sch: Schematic | null = null;
  private sheet = 0;
  /** The sheet's place and size on screen: its top left and screen pixels per sheet unit. */
  private x = 0;
  private y = 0;
  private scale = 1;
  private timer = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly store: SchematicSource,
    private readonly title: () => string,
    private readonly changed: (open: boolean) => void,
    /** Space kept clear at the top left (the desk's camera buttons sit there). */
    private readonly insetLeft = 56,
  ) {}

  get isOpen(): boolean {
    return this.root !== null;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    if (this.root) return;
    const root = el('div', this.insetLeft ? 'schem' : 'schem schem-full');
    root.id = 'schem';
    root.innerHTML =
      '<div class="schem-bar"><div class="schem-tabs" role="tablist" aria-label="Sheets"></div>' +
      '<span class="schem-sp"></span><button class="btn schem-pdf">Download PDF</button>' +
      '<button class="ib schem-x" data-tip="Close" data-key="Esc" aria-label="Close schematic"></button></div>' +
      '<div class="schem-page"><div class="schem-sheet"></div></div>' +
      '<p class="schem-empty" hidden>Nothing to draw yet. Put a part on a breadboard and its schematic shows here.</p>' +
      '<div class="schem-tip" hidden></div>';
    root.querySelector('.schem-x')!.append(icon('close'));
    this.host.append(root);
    this.root = root;
    this.bind(root);
    this.redraw();
    this.fit();
    this.unsubscribe =
      this.store.subscribe?.(() => {
        window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.redraw(), 200);
      }) ?? null;
    window.addEventListener('keydown', this.onKey, true);
    this.changed(true);
  }

  /** The keys that move the view, for the sheet: the desk behind it would only be found moved later. */
  private readonly onKey = (e: KeyboardEvent): void => {
    if ((e.target as HTMLElement).closest?.('input, textarea, select')) return;
    if (document.querySelector('.menu.open') || e.ctrlKey || e.metaKey || e.altKey) return;
    const does = this.keys[e.key];
    if (!does) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    does();
  };

  private readonly keys: Readonly<Record<string, () => void>> = {
    Escape: () => this.close(),
    Home: () => this.fit(),
    '+': () => this.zoom(0.7),
    '=': () => this.zoom(0.7),
    '-': () => this.zoom(1 / 0.7),
    ArrowUp: () => this.pan(0, KEY_PAN),
    ArrowDown: () => this.pan(0, -KEY_PAN),
    ArrowLeft: () => this.pan(KEY_PAN, 0),
    ArrowRight: () => this.pan(-KEY_PAN, 0),
  };

  private pan(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.place();
  }

  close(): void {
    if (!this.root) return;
    window.clearTimeout(this.timer);
    this.unsubscribe?.();
    this.unsubscribe = null;
    window.removeEventListener('keydown', this.onKey, true);
    this.root.remove();
    this.root = null;
    this.sch = null;
    this.changed(false);
  }

  /** Draws the circuit again, keeping the sheet and the view where they were. */
  redraw(): void {
    if (!this.root) return;
    const doc = this.store.doc;
    const empty = doc.parts.length === 0 && !doc.supplies?.length && !doc.generators?.length;
    this.root.querySelector<HTMLElement>('.schem-empty')!.hidden = !empty;
    this.root.querySelector<HTMLElement>('.schem-page')!.hidden = empty;
    this.root.querySelector<HTMLButtonElement>('.schem-pdf')!.disabled = empty;
    this.sch = empty ? null : schematicOf(doc, this.title());
    const count = this.sch?.sheets.length ?? 0;
    this.sheet = Math.min(this.sheet, Math.max(0, count - 1));
    const tabs = this.root.querySelector<HTMLElement>('.schem-tabs')!;
    tabs.replaceChildren();
    if (count > 1) {
      for (let i = 0; i < count; i++) {
        const b = el('button', 'schem-tab', `Sheet ${i + 1}`);
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(i === this.sheet));
        b.addEventListener('click', () => this.show(i));
        tabs.append(b);
      }
    }
    this.paint();
  }

  private paint(): void {
    const box = this.root!.querySelector<HTMLElement>('.schem-sheet')!;
    box.innerHTML = this.sch ? sheetSvg(this.sch.sheets[this.sheet]) : '';
    this.root!.querySelectorAll('.schem-tab').forEach((b, i) =>
      b.setAttribute('aria-selected', String(i === this.sheet)),
    );
    this.place();
  }

  show(i: number): void {
    if (!this.sch || i === this.sheet) return;
    this.sheet = i;
    this.paint();
  }

  private page(): HTMLElement {
    return this.root!.querySelector<HTMLElement>('.schem-page')!;
  }

  private place(): void {
    const s = this.root?.querySelector<HTMLElement>('.schem-sheet');
    if (!s) return;
    s.style.width = `${SHEET_W}px`;
    s.style.height = `${SHEET_H}px`;
    s.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
  }

  /** The whole sheet in view. */
  fit(): void {
    if (!this.root) return;
    const r = this.page().getBoundingClientRect();
    const pad = 24;
    this.scale = Math.min((r.width - 2 * pad - this.insetLeft) / SHEET_W, (r.height - 2 * pad) / SHEET_H);
    this.x = (r.width - SHEET_W * this.scale) / 2 + this.insetLeft / 2;
    this.y = (r.height - SHEET_H * this.scale) / 2;
    this.place();
  }

  /** Zooms by `f` about a point on the page (its middle when not given). */
  zoom(f: number, px?: number, py?: number): void {
    if (!this.root) return;
    const r = this.page().getBoundingClientRect();
    const cx = px ?? r.width / 2;
    const cy = py ?? r.height / 2;
    const next = Math.min(8, Math.max(0.15, this.scale / f));
    const k = next / this.scale;
    this.x = cx - (cx - this.x) * k;
    this.y = cy - (cy - this.y) * k;
    this.scale = next;
    this.place();
  }

  private bind(root: HTMLElement): void {
    root.querySelector('.schem-x')!.addEventListener('click', () => this.close());
    root.querySelector('.schem-pdf')!.addEventListener('click', () => {
      if (!this.sch) return;
      const name = this.title();
      download(
        `${safeFileName(name, 'circuit')} schematic.pdf`,
        new Blob([schematicPdf(this.sch, name)], { type: 'application/pdf' }),
      );
    });
    const page = root.querySelector<HTMLElement>('.schem-page')!;
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = page.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    page.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.ctrlKey || !e.shiftKey) this.zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), ...local(e));
        else {
          this.x -= e.deltaY;
          this.place();
        }
      },
      { passive: false },
    );
    // Drag to move; two fingers pinch.
    const pointers = new Map<number, [number, number]>();
    let moved = false;
    page.addEventListener('dragstart', (e) => e.preventDefault());
    page.addEventListener('selectstart', (e) => e.preventDefault());
    page.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      pointers.set(e.pointerId, local(e));
      moved = false;
      page.setPointerCapture(e.pointerId);
    });
    page.addEventListener('pointermove', (e) => {
      const was = pointers.get(e.pointerId);
      if (!was) return this.hover(e);
      const now = local(e);
      if (pointers.size === 1) {
        this.x += now[0] - was[0];
        this.y += now[1] - was[1];
      } else {
        const [a, b] = [...pointers.values()];
        const other = a === was ? b : a;
        const d0 = Math.hypot(was[0] - other[0], was[1] - other[1]);
        const d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
        if (d0 > 0) this.zoom(d0 / d1, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
      }
      if (Math.abs(now[0] - was[0]) + Math.abs(now[1] - was[1]) > 0) moved = true;
      pointers.set(e.pointerId, now);
      this.place();
    });
    const up = (e: PointerEvent): void => {
      pointers.delete(e.pointerId);
    };
    page.addEventListener('pointerup', (e) => {
      up(e);
      if (!moved) this.click(e);
    });
    page.addEventListener('pointercancel', up);
    page.addEventListener('pointerleave', () => this.light(null));
  }

  private netAt(e: Event): number | null {
    const t = (e.target as Element).closest?.('[data-net]');
    return t ? Number(t.getAttribute('data-net')) : null;
  }

  private hover(e: PointerEvent): void {
    const net = this.netAt(e);
    this.light(net);
    const tip = this.root!.querySelector<HTMLElement>('.schem-tip')!;
    const info = net === null ? null : this.sch?.nets.find((n) => n.id === net);
    if (!info) {
      tip.hidden = true;
      return;
    }
    const r = this.root!.getBoundingClientRect();
    const sheets = this.sch!.netSheets[net!] ?? [];
    tip.textContent =
      `${info.name} (${info.pins.length} pin${info.pins.length === 1 ? '' : 's'})` +
      (sheets.length > 1 ? `, on sheets ${sheets.map((s) => s + 1).join(' and ')}` : '');
    tip.style.left = `${e.clientX - r.left + 12}px`;
    tip.style.top = `${e.clientY - r.top + 16}px`;
    tip.hidden = false;
  }

  private lit: number | null = null;

  /** Lights one net (or none): the rest fades back. */
  private light(net: number | null): void {
    if (net === this.lit || !this.root) return;
    this.lit = net;
    const svg = this.root.querySelector('.schem-sheet svg');
    if (!svg) return;
    svg.querySelectorAll('.lit').forEach((n) => n.classList.remove('lit'));
    svg.classList.toggle('dim', net !== null);
    if (net !== null) svg.querySelectorAll(`[data-net="${net}"]`).forEach((n) => n.classList.add('lit'));
    if (net === null) this.root.querySelector<HTMLElement>('.schem-tip')!.hidden = true;
  }

  /** Clicking a net that carries on elsewhere goes to the next sheet it is on. */
  private click(e: PointerEvent): void {
    const net = this.netAt(e);
    if (net === null || !this.sch) return;
    const sheets = this.sch.netSheets[net] ?? [];
    const next = sheets.find((s) => s > this.sheet) ?? sheets.find((s) => s !== this.sheet);
    if (next === undefined) return;
    this.show(next);
    this.light(null);
    this.lit = null;
    this.light(net);
  }
}
