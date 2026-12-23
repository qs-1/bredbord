// The serial monitor's graph: a line for each number a program keeps printing, on one scale. Pointing at it says
// what each one was, and pressing a name takes its line away, for when a big one squashes the rest.

import { el, setText } from '../ui/dom';
import { plotOf, ticksOf, type Plot, type Series } from './plot';

/** The lines' colours, in this order: told apart by people who see red and green alike, and clear on the panel. */
export const LINE_COLORS = ['#2a62d8', '#dd6410', '#0f8f6b', '#a13fc4', '#a87a00', '#d6336c'] as const;
/** As many of the last lines as there are is what's drawn; fewer than the least leaves room for more to come. */
const SHOWN = { least: 50, most: 400 };
const PAD = { top: 8, right: 12, bottom: 10, left: 8 };

const numeral = (v: number): string => {
  const a = Math.abs(v);
  return (a >= 1e6 || (a < 1e-3 && a > 0) ? v.toExponential(2) : String(Number(v.toPrecision(6)))).replace('-', '−');
};

export class SerialGraph {
  readonly root = el('div', 'code-graph');
  private readonly names = el('div', 'code-lines');
  private readonly plot = el('div', 'code-plot');
  private readonly canvas = el('canvas');
  private readonly tip = el('div', 'code-tip');
  private readonly empty = el('p', '', '');
  private data: Plot = { series: [], lines: 0 };
  /** Lines taken away, by name, and the colour each name was given. */
  private readonly off = new Set<string>();
  private readonly colors = new Map<string, string>();
  private named = '';
  private hover: number | null = null;
  private text = '';

  constructor() {
    this.canvas.setAttribute('role', 'img');
    this.tip.hidden = true;
    this.plot.append(this.canvas, this.tip);
    this.root.append(this.names, this.plot, this.empty);
    setText(this.empty, 'Print a number on each line to see it here, such as “Light: 512”');
    this.canvas.addEventListener('pointermove', (e) => this.point(e.offsetX));
    this.canvas.addEventListener('pointerdown', (e) => this.point(e.offsetX));
    this.canvas.addEventListener('pointerleave', () => this.point(null));
    new ResizeObserver(() => this.draw()).observe(this.plot);
  }

  /** Draws what's in `text`; `cut` says its start is gone. */
  show(text: string, cut: boolean): void {
    if (text === this.text) return;
    // Started again: what was printed before is gone, and so are the names it went by.
    if (!text.startsWith(this.text.slice(0, 20)) && !cut) {
      this.colors.clear();
      this.off.clear();
    }
    this.text = text;
    this.data = plotOf(text, cut);
    this.listNames();
    this.draw();
  }

  /** The lines that are drawn: six at most, each in the colour it first had. */
  private get lines(): Series[] {
    for (const { name } of this.data.series) {
      const free = LINE_COLORS.find((c) => ![...this.colors.values()].includes(c));
      if (!this.colors.has(name) && free) this.colors.set(name, free);
    }
    return this.data.series.filter((s) => this.colors.has(s.name) && !this.off.has(s.name));
  }

  private listNames(): void {
    void this.lines;
    const { series } = this.data;
    const some = series.length > 0;
    this.empty.hidden = some;
    this.plot.hidden = !some;
    const all = series.filter((s) => this.colors.has(s.name));
    this.names.hidden = !some || (all.length === 1 && !all[0].name);
    const left = series.length - all.length;
    const key = JSON.stringify([all.map((s) => s.name), left]);
    if (key === this.named) return;
    this.named = key;
    this.names.replaceChildren(
      ...all.map(({ name }) => {
        const b = el('button');
        const dot = el('i');
        dot.style.background = this.colors.get(name)!;
        b.append(dot, name || 'Value');
        b.setAttribute('aria-pressed', String(!this.off.has(name)));
        b.addEventListener('click', () => {
          if (!this.off.delete(name)) this.off.add(name);
          b.setAttribute('aria-pressed', String(!this.off.has(name)));
          this.draw();
        });
        return b;
      }),
      ...(left > 0 ? [el('span', '', `and ${left} more`)] : []),
    );
  }

  /** The stretch of printed lines that's drawn, and where one of them is across the graph. */
  private get across(): { from: number; count: number; left: number; width: number } {
    const count = Math.min(SHOWN.most, Math.max(SHOWN.least, this.data.lines));
    const left = this.gutter;
    return { from: Math.max(0, this.data.lines - count), count, left, width: this.plot.clientWidth - left - PAD.right };
  }
  private gutter = 40;

  private point(x: number | null): void {
    const { from, count, left, width } = this.across;
    const at = x === null ? null : from + Math.round(((x - left) / width) * (count - 1));
    this.hover = at === null ? null : Math.max(from, Math.min(this.data.lines - 1, at));
    this.draw();
  }

  private draw(): void {
    const { clientWidth: w, clientHeight: h } = this.plot;
    if (!w || !h) return;
    const px = window.devicePixelRatio || 1;
    const { canvas } = this;
    if (canvas.width !== Math.round(w * px) || canvas.height !== Math.round(h * px)) {
      canvas.width = Math.round(w * px);
      canvas.height = Math.round(h * px);
    }
    const g = canvas.getContext('2d')!;
    const style = getComputedStyle(this.root);
    const ink = (name: string): string => style.getPropertyValue(name);
    g.setTransform(px, 0, 0, px, 0, 0);
    g.clearRect(0, 0, w, h);
    const { from } = this.across;
    const lines = this.lines.map((s) => ({ s, first: Math.max(0, s.at.findIndex((i) => i >= from) - 1) }));
    const values = lines.flatMap(({ s, first }) => s.value.slice(first));
    if (!values.length) return this.say(null, []);
    const ticks = ticksOf(Math.min(...values), Math.max(...values), Math.max(2, Math.min(5, Math.floor(h / 36))));
    const [low, high] = [ticks[0], ticks[ticks.length - 1]];
    g.font = `400 11px ${ink('--font')}`;
    this.gutter = PAD.left + Math.ceil(Math.max(...ticks.map((t) => g.measureText(numeral(t)).width))) + 8;
    const { count, left, width } = this.across;
    const X = (i: number): number => left + ((i - from) / (count - 1)) * width;
    const Y = (v: number): number => h - PAD.bottom - ((v - low) / (high - low)) * (h - PAD.top - PAD.bottom);

    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.lineWidth = 1;
    for (const t of ticks) {
      const y = Math.round(Y(t)) + 0.5;
      g.strokeStyle = t === 0 && low < 0 ? ink('--line-2') : ink('--line');
      g.beginPath();
      g.moveTo(left, y);
      g.lineTo(w - PAD.right, y);
      g.stroke();
      g.fillStyle = ink('--ink-3');
      g.fillText(numeral(t), left - 8, y);
    }
    g.save();
    g.beginPath();
    g.rect(left, 0, w - left, h);
    g.clip();
    g.lineWidth = 2;
    g.lineJoin = g.lineCap = 'round';
    for (const { s, first } of lines) {
      g.strokeStyle = this.colors.get(s.name)!;
      g.beginPath();
      for (let k = first; k < s.at.length; k++) g.lineTo(X(s.at[k]), Y(s.value[k]));
      g.stroke();
    }
    g.restore();

    // What each was where it's pointed at: the last value printed by then, for one that wasn't on that very line.
    const { hover } = this;
    const there =
      hover === null
        ? []
        : lines.flatMap(({ s }) => {
            const k = s.at.findLastIndex((i) => i <= hover);
            return k < 0 ? [] : [{ s, at: s.at[k], value: s.value[k] }];
          });
    if (hover !== null) {
      const x = Math.round(X(hover)) + 0.5;
      g.strokeStyle = ink('--ink-3');
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, PAD.top);
      g.lineTo(x, h - PAD.bottom);
      g.stroke();
      for (const { s, at, value } of there) {
        g.beginPath();
        g.arc(X(at), Y(value), 4, 0, 2 * Math.PI);
        g.fillStyle = this.colors.get(s.name)!;
        g.strokeStyle = ink('--bar');
        g.lineWidth = 2;
        g.fill();
        g.stroke();
      }
    }
    this.say(hover === null ? null : X(hover), there);
    const last = lines.map(({ s }) => `${s.name || 'Value'} ${numeral(s.value.at(-1)!)}`);
    canvas.setAttribute('aria-label', `Graph of what it prints: now ${last.join(', ')}`);
  }

  private say(x: number | null, there: readonly { s: Series; value: number }[]): void {
    this.tip.hidden = x === null || !there.length;
    if (this.tip.hidden) return;
    this.tip.replaceChildren(
      ...there.map(({ s, value }) => {
        const row = el('div');
        const dot = el('i');
        dot.style.background = this.colors.get(s.name)!;
        row.append(dot, ...(s.name ? [el('span', '', s.name)] : []), el('b', '', numeral(value)));
        return row;
      }),
    );
    // On the side with room for it.
    const right = x! > this.plot.clientWidth / 2;
    this.tip.style.left = right ? '' : `${x! + 10}px`;
    this.tip.style.right = right ? `${this.plot.clientWidth - x! + 10}px` : '';
  }
}
