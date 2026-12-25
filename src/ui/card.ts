// What the selection card's builders are handed, and the pieces a card is made of: rows of
// "label | control", notes, warnings, joined choice buttons, dropdowns, checkboxes and folds.

import type { SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import type { Id } from '../engine/circuit';
import { nextValue, readValue, splitValue, UNITS, VALUE_EXAMPLE, type Unit } from '../engine/values';
import { el, setText } from './dom';
import { syncSelect } from './dropdowns';
import { icon, pxSVG } from './px';
import { readJson, writeJson } from '../app/settings';

export interface InspectorDeps {
  readonly store: Store;
  readonly tools: Tools;
  readonly sim: Simulation;
  readonly sync: SceneSync;
  toast(message: string, ms?: number): void;
  /**
   * The circuit is somebody else's, to play with and look at (src/play): what a hand does at a bench works, a switch
   * or a knob or what a sensor feels, and what it's built of is only there to read.
   */
  readonly readOnly?: boolean;
  /** Opens the file picker for an EEPROM's image, or one for a Nano to program, to be loaded into part `id`. */
  pickFile(id: Id): void;
  /** Opens the Code panel on this part. */
  openCode(id: Id): void;
  /** Shows the web page board `id` serves. */
  openPage(id: Id): void;
  /** Shows the dock's bus trace. */
  showBus(): void;
}

/** Registers something to run on every refresh while its card is up (readings that change as the circuit runs). */
export type Live = (update: () => void) => void;

/**
 * How often numbers that change all the time (readings, a CPU's registers, a chip's bytes) change on the
 * card while the circuit runs: every frame, they flicker too fast to read. Paused or stepped, they change at once.
 */
export const READING_MS = 400;

/** A reading to three figures, in the size of unit that suits it: 12.3 mA, 5.00 V, 410 µA. */
export function formatAmount(amount: number, unit: 'V' | 'A' | 'W'): string {
  const a = Math.abs(amount);
  if (!(a >= 5e-7)) return `0 ${unit}`;
  const [scale, size] = a >= 0.9995 ? [1, ''] : a >= 0.9995e-3 ? [1e3, 'm'] : [1e6, 'µ'];
  const text = a * scale >= 999.5 ? (amount * scale).toFixed(0) : (amount * scale).toPrecision(3);
  return `${text.replace('-', '−')} ${size}${unit}`;
}

/** A value and the text it's shown with. */
export type Option<V> = readonly [value: V, label: string];

/** The card being built: its body, and helpers that put rows into it. */
function warning(text: string): HTMLElement {
  const w = el('div', 'warn');
  w.append(icon('warn', true), el('span', '', text));
  return w;
}

export class Card {
  constructor(
    readonly body: HTMLElement,
    readonly live: Live,
    /** Like `live`, for numbers that change all the time: brought up to date a few times a second while it runs. */
    readonly slow: Live = live,
    readonly readOnly = false,
  ) {}

  row(label: string | HTMLElement, control: HTMLElement | string, into: HTMLElement = this.body): HTMLElement {
    const row = el('div', 'row');
    if (typeof label === 'string') row.append(el('span', '', label));
    else row.append(label);
    row.append(typeof control === 'string' ? el('span', 'val', control) : control);
    into.append(row);
    return row;
  }

  /** A row that changes what the circuit is built of; where that can't be changed, `now` says what it is. */
  setting(label: string, now: string, control: () => HTMLElement): void {
    this.row(label, this.readOnly ? now : control());
  }

  note(text: string, into: HTMLElement = this.body): HTMLElement {
    const n = el('div', 'cnote', text);
    into.append(n);
    return n;
  }

  /** Problems, which come and go as the circuit is put right: at once, but the numbers in them only now and then. */
  warnings(read: () => string[]): void {
    const list = el('div', 'warns');
    let shown: string | null = null;
    const update = (key: (lines: string) => string) => (): void => {
      const lines = read();
      const now = lines.join('\n');
      if (shown !== null && key(now) === key(shown)) return;
      shown = now;
      list.hidden = !now;
      list.replaceChildren(...lines.map(warning));
    };
    const besidesNumbers = update((lines) => lines.replace(/[\d.]+/g, '#'));
    besidesNumbers();
    this.live(besidesNumbers);
    this.slow(update((lines) => lines));
    this.body.append(list);
  }

  /** A row whose value changes as the circuit runs. */
  reading(label: string, read: () => string, into: HTMLElement = this.body): void {
    const out = el('span', 'val');
    const update = (): void => setText(out, read());
    update();
    this.slow(update);
    this.row(label, out, into);
  }

  /** A fold: its title as a button, and what's under it, shown while it's open. Remembered by title. */
  fold(title: string, build: (into: HTMLElement) => void, openAtFirst = false): void {
    const all = readJson('folded', {}) as Record<string, boolean>;
    let open = typeof all === 'object' && all && title in all ? !all[title] : openAtFirst;
    const head = el('button', 'fold-h');
    head.append(icon('chevr', true), document.createTextNode(title));
    const body = el('div', 'fold-b');
    const show = (): void => {
      head.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
    };
    head.addEventListener('click', () => {
      open = !open;
      const now = readJson('folded', {}) as Record<string, boolean>;
      writeJson('folded', { ...(typeof now === 'object' && now ? now : {}), [title]: !open });
      show();
    });
    build(body);
    show();
    this.body.append(head, body);
  }
}

/** Joined choice buttons, one of them pressed. */
export function choice<V extends string | number>(
  options: readonly Option<V>[],
  current: V,
  pick: (v: V) => void,
  disabled = false,
): HTMLElement {
  const group = el('div', 'grp cardgrp');
  for (const [v, label] of options) {
    const b = el('button', v === current ? 'on' : '', label);
    b.disabled = disabled && v !== current;
    b.addEventListener('click', () => {
      if (v !== current) pick(v);
    });
    group.append(b);
  }
  return group;
}

/** A dropdown, drawn as the page's own button and menu (menus.ts). */
export function select<V extends string | number>(
  options: readonly Option<V>[],
  current: V,
  pick: (v: V) => void,
  label = '',
): HTMLSelectElement {
  const s = el('select', 'sel');
  if (label) s.setAttribute('aria-label', label);
  for (const [v, text] of options) {
    const o = el('option', '', text);
    o.value = String(v);
    o.selected = v === current;
    s.append(o);
  }
  s.addEventListener('change', () => pick(options[s.selectedIndex][0]));
  return s;
}

/** A dropdown of standard values; a value off the list (from a file, say) is slotted in where it belongs. */
export function valueSelect(
  values: readonly number[],
  current: number,
  format: (v: number) => string,
  pick: (v: number) => void,
  label = '',
): HTMLSelectElement {
  const all = values.includes(current) ? values : [...values, current].sort((a, b) => a - b);
  return select(
    all.map((v) => [v, format(v)] as const),
    current,
    pick,
    label,
  );
}

/**
 * A box to type a value in as it's printed (4k7, 22n), with its unit beside it. The up and down keys go
 * through the values that are sold. `leave`: it was left without a new value.
 */
export function valueField(
  unit: Unit,
  current: number,
  pick: (v: number) => void,
  label: string,
  leave?: () => void,
): { pair: HTMLElement; input: HTMLInputElement } {
  const pair = el('div', 'pair');
  const input = el('input', 'inp');
  const { n, scale } = splitValue(current, unit);
  input.value = String(n);
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', label);
  input.dataset.tip = `Type it as it’s printed, like ${VALUE_EXAMPLE[unit]}`;
  const units = select(UNITS[unit], scale, () => commit(), 'Unit');
  const show = (v: number): void => {
    const at = splitValue(v, unit);
    input.value = String(at.n);
    units.value = String(at.scale);
    syncSelect(units);
  };
  const written = (): string => `${input.value} ${units.value}`;
  const before = written();
  const commit = (): void => {
    const v = written() === before ? null : readValue(input.value, unit, Number(units.value));
    if (v !== null) return pick(v);
    show(current);
    leave?.();
  };
  // Going from the number to its unit isn't leaving: the two are one value.
  pair.addEventListener('focusout', (e) => {
    const to = e.relatedTarget as Element | null;
    if (!pair.contains(to) && !to?.closest('.ddm')) commit();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') show(current);
    if (e.key === 'Enter' || e.key === 'Escape') input.blur();
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const from = readValue(input.value, unit, Number(units.value)) ?? current;
    show(nextValue(from, e.key === 'ArrowUp' ? 1 : -1, unit));
  });
  pair.append(input, units);
  return { pair, input };
}

/** A dropdown of the usual values, with "Other…" for typing any. */
export function valueOrOther(
  values: readonly number[],
  current: number,
  format: (v: number) => string,
  unit: Unit,
  pick: (v: number) => void,
  label: string,
): HTMLElement {
  const box = el('div', 'value');
  const list = values.includes(current) ? values : [...values, current].sort((a, b) => a - b);
  const other = -1;
  const usual = (): void => {
    const s = select([...list.map((v) => [v, format(v)] as const), [other, 'Other…'] as const], current, choose, label);
    box.replaceChildren(s);
  };
  const choose = (v: number): void => {
    if (v !== other) return pick(v);
    const { pair, input } = valueField(unit, current, pick, label, usual);
    box.replaceChildren(pair);
    input.select();
  };
  usual();
  return box;
}

/** A square checkbox with its label. */
export function checkbox(on: boolean, label: string | HTMLElement, toggle: (on: boolean) => void): HTMLButtonElement {
  const b = el('button', 'cb');
  b.setAttribute('role', 'checkbox');
  b.setAttribute('aria-checked', String(on));
  const box = el('i');
  box.innerHTML = pxSVG('check', '#fff');
  b.append(box, typeof label === 'string' ? document.createTextNode(label) : label);
  b.addEventListener('click', () => toggle(b.getAttribute('aria-checked') !== 'true'));
  return b;
}

/** A whole number to type in, with a button either side of it for one less and one more. */
export function stepper(
  live: Live,
  read: () => number,
  range: {
    readonly max: number;
    readonly label: string;
    readonly less: string;
    readonly more: string;
    /** The keys that do the same, less and more. */
    readonly keys?: readonly [string, string];
    /** It makes no difference as things are. */
    readonly off?: boolean;
  },
  set: (v: number) => void,
): HTMLElement {
  const box = numberField(live, read, { min: 1, step: 1, unit: '', label: range.label, max: Infinity }, set);
  box.classList.add('steps');
  const step = (by: 1 | -1): HTMLButtonElement => {
    const b = el('button');
    b.append(icon(by > 0 ? 'plus' : 'minus', true));
    b.dataset.tip = by > 0 ? range.more : range.less;
    if (range.keys) b.dataset.key = range.keys[by > 0 ? 1 : 0];
    b.setAttribute('aria-label', b.dataset.tip);
    b.addEventListener('click', () => set(read() + by));
    return b;
  };
  const [less, more] = [step(-1), step(1)];
  const buttons = el('div', 'grp cardgrp');
  buttons.append(less, more);
  box.append(buttons);
  const input = box.querySelector('input')!;
  const update = (): void => {
    input.disabled = !!range.off;
    less.disabled = !!range.off || read() <= 1;
    more.disabled = !!range.off || read() >= range.max;
  };
  update();
  live(update);
  return box;
}

/** A number box with its unit, kept in step with the value while it isn't being typed in. */
export function numberField(
  live: Live,
  read: () => number,
  range: { min: number; max: number; step: number; unit: string; label: string },
  set: (v: number) => void,
): HTMLElement {
  const wrap = el('div', 'pair');
  const input = el('input', 'inp');
  input.inputMode = 'decimal';
  input.setAttribute('aria-label', range.label);
  const update = (): void => {
    if (document.activeElement === input) return;
    const v = String(Math.round(read() * 100) / 100);
    if (input.value !== v) input.value = v;
  };
  update();
  live(update);
  const commit = (): void => {
    const v = Number(input.value.replace(',', '.'));
    if (Number.isFinite(v)) set(Math.min(range.max, Math.max(range.min, v)));
    update();
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') {
      input.value = '';
      input.blur();
    }
  });
  input.addEventListener('blur', update);
  wrap.append(input);
  if (range.unit) wrap.append(el('span', 'unit', range.unit));
  return wrap;
}
